<template>
  <div class="discord-chat column no-wrap" data-test="discord-chat">
    <recess class="col-grow">
      <div ref="scroll" class="absolute-fit scroll" @scroll="onScroll">
        <div class="q-px-md q-py-sm">
          <div v-if="isEmpty" class="text-center q-pa-md">
            {{ $t("hint.noChat") }}
          </div>
          <template v-for="row in rows">
            <div
              v-if="row.ply"
              :key="row.key"
              class="fullwidth-padded-md q-py-xs q-my-md"
              data-test="chat-move"
            >
              <q-separator class="q-mb-xs" />
              <Linenum
                v-if="row.ply.linenum"
                :linenum="row.ply.linenum"
                no-branch
              />
              <Ply class="text-no-wrap" :ply="row.ply" no-branches />
            </div>
            <q-chat-message
              v-else
              :key="row.key"
              :sent="row.isSent"
              :bg-color="row.bgColor"
              :text-color="row.textColor"
            >
              <template v-slot:name>
                <span class="ellipsis" data-test="chat-name">{{
                  row.name
                }}</span>
                <span
                  class="chat-time"
                  data-test="chat-time"
                  :title="absoluteTime(row.messages[0])"
                  >{{ relativeTime(row.messages[0]) }}</span
                >
              </template>
              <template v-slot:avatar>
                <PlayerAvatar
                  class="q-message-avatar"
                  :class="`q-message-avatar--${
                    row.isSent ? 'sent' : 'received'
                  }`"
                  :value="row.name"
                  :src="row.avatar"
                  size="md"
                />
              </template>
              <div
                v-for="(message, i) in row.messages"
                :key="message.id"
                class="chat-message"
                :class="{ 'chat-highlight': message.id === highlightedID }"
                :data-chat-id="message.id"
                :title="absoluteTime(message)"
              >
                <!-- The first has it in the header -->
                <div v-if="i" class="screen-reader-only" data-test="chat-said">
                  {{ message.name }}, {{ absoluteTime(message) }}
                </div>
                <ChatReply
                  v-if="message.replyTo"
                  :reply="message.replyTo"
                  :is-loaded="messageIDs.has(message.replyTo.id)"
                  @jump="jumpTo"
                />
                <!-- Empty when it's only images -->
                <ChatText
                  v-if="message.content !== ''"
                  :message="message"
                  :user-id="(user && user.discordId) || null"
                  @hook:updated="stayAtEnd"
                />
                <span
                  v-if="message.editedAt && message.content !== ''"
                  class="chat-edited"
                  v-text="` ${$t('hint.edited')}`"
                />
                <ChatImages
                  v-if="message.images.length"
                  :images="message.images"
                  :revealed="revealed"
                  :broken="broken"
                  @open="openViewer"
                  @reveal="$set(revealed, $event, true)"
                  @broken="setBroken"
                  @loaded="$delete(brokenURLs, $event)"
                  @hook:updated="stayAtEnd"
                />
                <!-- With no text to end, it's after the images -->
                <span
                  v-if="message.editedAt && message.content === ''"
                  class="chat-edited"
                  v-text="$t('hint.edited')"
                />
              </div>
            </q-chat-message>
          </template>
        </div>
      </div>
      <q-resize-observer @resize="stayAtEnd" />
    </recess>
    <div>
      <q-input
        ref="input"
        v-if="canChat"
        v-model="draft"
        @keydown.enter.exact.prevent="send"
        @keydown.esc="$refs.input.blur()"
        class="footer-toolbar bg-ui col-grow q-pa-sm items-end"
        data-test="chat-input"
        :placeholder="$t('Message')"
        maxlength="2000"
        :dark="isInputDark"
        :bg-color="seat ? `player${seat}` : 'ui'"
        dense
        rounded
        autogrow
        outlined
      >
        <template v-slot:append>
          <!-- Pressing it doesn't take the focus, and a phone's keyboard with
          it, from the input -->
          <div @mousedown.prevent>
            <q-btn
              @click="send"
              data-test="chat-send"
              icon="send"
              :color="seat ? `player${3 - seat}` : 'primary'"
              :disable="!draft.trim()"
              :loading="isSending"
              flat
              dense
              round
            />
          </div>
        </template>
      </q-input>
      <div
        v-else-if="closedReason"
        class="column items-center q-gutter-y-sm bg-ui q-pa-sm text-center"
      >
        <div>{{ $t(closedReason) }}</div>
        <q-btn
          v-if="closedReason === 'hint.chatMovedOn'"
          @click="openNextGame"
          :label="$t('Open')"
          icon="discord"
          color="primary"
          class="text-textDark"
        />
        <q-btn
          v-if="closedReason === 'hint.discordChatSignIn'"
          @click="signInWithDiscord()"
          :label="$t('Sign in with Discord')"
          icon="discord"
          color="primary"
          class="text-textDark"
        />
      </div>
    </div>
    <ImageViewer
      v-model="isViewing"
      :images="gallery"
      :start="viewedID"
      @broken="setBroken"
    />
  </div>
</template>

<script>
import ChatImages from "../chat/ChatImages";
import ChatReply from "../chat/ChatReply";
import ChatText from "../chat/ChatText";
import Linenum from "../PTN/Linenum";
import Ply from "../PTN/Ply";
import PlayerAvatar from "../general/PlayerAvatar";

import ImageViewer from "../../dialogs/ImageViewer";

import account from "../../mixins/account";

import { galleryOf } from "../../utils/chatImages";

import { format, formatDistanceToNow } from "date-fns";

// Messages of one author this close together share a group, as in Discord
const GROUP_MS = 7 * 6e4;
// How near the end of the list still counts as reading its end
const END_SLACK = 8;
// How long a message that was jumped to stays marked
const HIGHLIGHT_MS = 1500;

// Who sent a message: a Discord account or, without its id, a name
const authorOf = ({ discordId, name }) =>
  discordId ? `id:${discordId}` : `name:${name}`;

const isSameDay = (a, b) => a.toDateString() === b.toDateString();

// What's left of a draft once `sent` has been, which goes without the space
// around it
const withoutSent = (draft, sent) => {
  sent = sent.trim();
  const text = draft.trimStart();
  if (!text.startsWith(sent)) {
    return draft;
  }
  const rest = text.slice(sent.length);
  return rest.trim() ? rest : "";
};

export default {
  name: "DiscordChat",
  components: {
    ChatImages,
    ChatReply,
    ChatText,
    ImageViewer,
    Linenum,
    Ply,
    PlayerAvatar,
  },
  mixins: [account],
  data() {
    return {
      draft: "",
      // The games whose message is being sent
      sendingIDs: [],
      // The message that was just jumped to
      highlightedID: null,
      // The spoiler images that have been uncovered while this game is open:
      // true by image id
      revealed: {},
      // The addresses of images that couldn't be loaded, by image id
      brokenURLs: {},
      // Whether the image viewer is open, and the image it was opened at
      isViewing: false,
      viewedID: undefined,
      timer: null,
    };
  },
  computed: {
    gameID() {
      return this.$store.state.game.config.id;
    },
    user() {
      return this.$store.state.online.user;
    },
    theme() {
      return this.$store.state.ui.theme;
    },
    messages() {
      return this.$store.getters["online/chatMessages"];
    },
    messageIDs() {
      return new Set(this.messages.map(({ id }) => id));
    },
    // The images that couldn't be loaded from where they are now: true by id
    broken() {
      const broken = {};
      this.messages.forEach(({ images }) =>
        images.forEach(({ id, url }) => {
          if (url && this.brokenURLs[id] === url) {
            broken[id] = true;
          }
        })
      );
      return broken;
    },
    gallery() {
      return galleryOf(this.messages, this);
    },
    isEmpty() {
      return Boolean(this.$store.state.online.chat) && !this.messages.length;
    },
    canChat() {
      return this.$store.getters["online/canChat"];
    },
    isSending() {
      return this.sendingIDs.includes(this.gameID);
    },
    discordIds() {
      return this.$store.state.game.config.discordIds || [];
    },
    seat() {
      return this.seatOf(this.user && this.user.discordId);
    },
    isInputDark() {
      return this.seat
        ? this.theme[`player${this.seat}Dark`]
        : this.theme.isDark;
    },
    nextGameId() {
      return this.$store.getters["online/nextGameId"];
    },
    // Why there's no input, or null
    closedReason() {
      // Anyone can go on to the next game
      if (this.nextGameId) {
        return "hint.chatMovedOn";
      }
      const game =
        this.$store.getters["online/isCurrentGame"] &&
        this.$store.state.online.currentGame.game;
      if (!game || !this.isKnown) {
        return null;
      }
      if (!game.discord || game.discord.exists === false) {
        return "hint.chatClosed";
      }
      return this.user && this.user.discordId ? null : "hint.discordChatSignIn";
    },
    // The main line's plies, by how many moves in they are
    mainLine() {
      const plies = [];
      const ptn = this.$store.state.game.ptn;
      (ptn ? ptn.allPlies : []).forEach((ply) => {
        if (ply && !ply.branch) {
          plies[ply.index] = ply;
        }
      });
      return plies;
    },
    // Groups of messages, and before each the last move made since the one
    // before it, or since the start
    rows() {
      const rows = [];
      let group = null;
      let previous = null;
      let plyIndex = 0;
      this.messages.forEach((message) => {
        // A message caught up later doesn't say when it was, in moves
        if (message.plyIndex !== null) {
          if (message.plyIndex > plyIndex) {
            const ply = this.mainLine[message.plyIndex - 1];
            if (ply) {
              rows.push({ key: `move:${message.id}`, ply });
              group = null;
            }
          }
          plyIndex = message.plyIndex;
        }
        if (
          !group ||
          // What it answers is shown above it
          message.replyTo ||
          authorOf(message) !== authorOf(previous) ||
          message.createdAt - previous.createdAt >= GROUP_MS ||
          !isSameDay(message.createdAt, previous.createdAt)
        ) {
          group = this.group(message);
          rows.push(group);
        }
        group.messages.push(message);
        previous = message;
      });
      return rows;
    },
  },
  methods: {
    seatOf(discordId) {
      return discordId ? this.discordIds.indexOf(discordId) + 1 : 0;
    },
    group({ id, discordId, name, avatar }) {
      const seat = this.seatOf(discordId);
      const isDark = seat ? this.theme[`player${seat}Dark`] : this.theme.isDark;
      return {
        key: id,
        name,
        avatar,
        isSent: Boolean(
          discordId && this.user && this.user.discordId === discordId
        ),
        bgColor: seat ? `player${seat}` : "ui",
        textColor: seat
          ? isDark
            ? "white"
            : "black"
          : isDark
          ? "textLight"
          : "textDark",
        messages: [],
      };
    },
    relativeTime(message) {
      return formatDistanceToNow(message.createdAt, { addSuffix: true });
    },
    absoluteTime(message) {
      return format(message.createdAt, this.$t("format.date-time-full"));
    },
    openNextGame() {
      this.$store
        .dispatch("online/OPEN_DISCORD_GAME", this.nextGameId)
        .catch(this.notifyError);
    },
    async send(event) {
      // Enter also ends a composition, as of Japanese text
      if (event && event.isComposing) {
        return;
      }
      const text = this.draft;
      const gameID = this.gameID;
      if (!this.canChat || this.isSending || !text.trim()) {
        return;
      }
      this.sendingIDs.push(gameID);
      // To the end at once, even for one who had scrolled up to read
      this.isAtEnd = true;
      this.stayAtEnd();
      const resets = this.draftResets;
      try {
        await this.$store.dispatch("online/SEND_CHAT", text);
        // The input stays open to typing: a disabled one would lose focus, and
        // close a phone's keyboard. What was added meanwhile is the next message,
        // as is one that no longer starts with what was sent
        if (this.draftResets === resets) {
          this.draft = withoutSent(this.draft, text);
        }
      } catch (error) {
        this.notifyError(error);
      }
      this.sendingIDs = this.sendingIDs.filter((id) => id !== gameID);
    },
    onScroll() {
      const el = this.$refs.scroll;
      // A list that isn't laid out says nothing about where the reader is
      if (el.clientHeight) {
        this.isAtEnd =
          el.scrollHeight - el.scrollTop - el.clientHeight <= END_SLACK;
      }
    },
    stayAtEnd() {
      const el = this.$refs.scroll;
      if (el && this.isAtEnd) {
        el.scrollTop = el.scrollHeight;
      }
    },
    // Put a message in the middle of the list, or its start at the top if it's
    // taller than the list, and mark it for a moment
    jumpTo(id) {
      const el = this.$refs.scroll;
      const target = el.querySelector(`[data-chat-id="${CSS.escape(id)}"]`);
      if (!target) {
        return;
      }
      const { top, height } = target.getBoundingClientRect();
      el.scrollTop +=
        top -
        el.getBoundingClientRect().top -
        Math.max(0, (el.clientHeight - height) / 2);
      // Now, as the scroll event comes after the update that marks it
      this.onScroll();
      this.highlightedID = id;
      window.clearTimeout(this.highlightTimer);
      this.highlightTimer = window.setTimeout(() => {
        this.highlightedID = null;
      }, HIGHLIGHT_MS);
    },
    openViewer(id) {
      this.viewedID = id;
      this.isViewing = true;
    },
    setBroken(id) {
      const image = this.messages
        .flatMap(({ images }) => images)
        .find((image) => image.id === id);
      // Unless it has been removed
      if (image) {
        this.$set(this.brokenURLs, id, image.url);
      }
    },
    updateTimer() {
      this.timer = window.setTimeout(() => {
        this.$forceUpdate();
        this.updateTimer();
      }, 3e4);
    },
  },
  watch: {
    // A draft belongs to the thread it was written for, and what became of its
    // images to one look at it
    gameID() {
      this.draft = "";
      this.draftResets += 1;
      this.revealed = {};
      this.brokenURLs = {};
      this.isViewing = false;
      this.isAtEnd = true;
    },
  },
  created() {
    this.isAtEnd = true;
    // How many times the draft has been cleared for another game
    this.draftResets = 0;
  },
  mounted() {
    this.stayAtEnd();
    this.updateTimer();
  },
  // A kept-alive tab panel comes back scrolled to its start
  activated() {
    this.$nextTick(this.stayAtEnd);
  },
  // The viewer is drawn outside the panel, and would stay
  deactivated() {
    this.isViewing = false;
  },
  updated() {
    this.stayAtEnd();
  },
  beforeDestroy() {
    window.clearTimeout(this.timer);
    window.clearTimeout(this.highlightTimer);
  },
};
</script>

<style lang="scss">
.discord-chat {
  // The author, then when the first message was sent. A long name is cut short
  .q-message-name {
    display: flex;
    align-items: baseline;
    column-gap: 8px;
    &--sent {
      justify-content: flex-end;
    }
  }
  .q-message-container > div:last-child {
    min-width: 0;
  }
  .chat-time {
    flex: none;
  }
  .chat-time,
  .chat-edited {
    font-size: 0.75rem;
    opacity: 0.6;
  }
  .chat-edited {
    white-space: nowrap;
  }
  // As large as its bubble, for its title
  .chat-message {
    margin: -$chat-message-text-padding;
    padding: $chat-message-text-padding;
    position: relative;
    border-radius: $chat-message-border-radius;
    transition: background 0.3s;
  }
  .chat-highlight {
    background: color-mix(in srgb, currentColor 25%, transparent);
  }
  // As high as the avatar, which is smaller than Quasar's
  .q-message-text:last-child {
    min-height: 32px;
  }
  .q-message-avatar.player-avatar {
    width: 32px;
    min-width: 32px;
    height: 32px;
    font-size: 32px;
  }
}
</style>
