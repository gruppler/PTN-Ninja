// @ts-check
// The store follows the Discord chat of the mirrored game on screen, and asks
// takBot to post in it. The specs play takBot's part.
const { test, expect } = require("@playwright/test");
const {
  answerRequests,
  connectDiscord,
  createAccount,
  deleteChat,
  openApp,
  pendingRequests,
  seedChat,
  seedTakbotGame,
  signIn,
  takbotGameID,
  expectChatSignIn,
} = require("./helpers");

test.describe.configure({ timeout: 120000 });

const TIMEOUT = 20000;
const THREAD = { guildId: "1", channelId: "2", parentId: "3", exists: true };

// One pixel
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

let counter = 0;
const unique = () => `${Date.now()}${counter++}`;

let stopTakbot = null;
test.afterEach(() => {
  if (stopTakbot) {
    stopTakbot();
    stopTakbot = null;
  }
});

/** Seed a mirrored game whose first seat is `discordId` */
async function seedGame(discordId = "1", options = {}) {
  const id = takbotGameID();
  await seedTakbotGame(id, {
    config: { discordIds: [discordId, "2"] },
    discord: THREAD,
    ...options,
  });
  return id;
}

/** Three messages of a game's thread, seeded out of order, a second apart */
async function seedMessages(gameId) {
  const now = Date.now();
  const ids = [1, 2, 3].map((n) => `${gameId}-${n}`);
  const times = [1, 2, 3].map((n) => new Date(now - 10000 + n * 1000));
  for (const n of [2, 3, 1]) {
    await seedChat(gameId, {
      id: ids[n - 1],
      name: "White",
      text: `Message ${n}`,
      createdAt: times[n - 1],
      plyIndex: n === 1 ? null : n,
      via: n === 3 ? "app" : "discord",
    });
  }
  return { ids, times };
}

const waitForGame = (page, id) =>
  expect
    .poll(
      () =>
        page.evaluate((id) => {
          const store = window.app?.$store;
          return (
            store?.state.game.config?.id === id &&
            store.state.online.currentGame?.id === id &&
            Boolean(store.state.online.currentGame.game)
          );
        }, id),
      { timeout: 30000 }
    )
    .toBe(true);

async function openGame(page, id) {
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
}

const chatTexts = (page) =>
  page.evaluate(() =>
    window.app.$store.getters["online/chatMessages"].map(({ text }) => text)
  );

const expectChat = (page, texts) =>
  expect.poll(() => chatTexts(page), { timeout: TIMEOUT }).toEqual(texts);

const chatListeners = (page) =>
  page.evaluate(() =>
    Object.keys(window.app.$store.state.online.listeners).filter((key) =>
      key.startsWith("chat:")
    )
  );

const signInAccount = async (page) =>
  signIn(page, await createAccount(`Chatter${Date.now().toString(36)}`));

async function signInConnected(page) {
  const discordId = unique();
  await signInAccount(page);
  await connectDiscord(page, discordId);
  return discordId;
}

const canChat = (page) =>
  page.evaluate(() => window.app.$store.getters["online/canChat"]);

test("the chat of the game on screen is followed", async ({ page }) => {
  const id = await seedGame();
  const { ids, times } = await seedMessages(id);
  const [first, second] = ids;
  const other = await seedGame();
  await seedChat(other, { id: `${other}-1`, text: "Elsewhere" });
  await openApp(page);
  await openGame(page, id);

  await expectChat(page, ["Message 1", "Message 2", "Message 3"]);
  expect(
    await page.evaluate(() =>
      window.app.$store.getters["online/chatMessages"].map((message) => ({
        ...message,
        createdAt: message.createdAt instanceof Date,
      }))
    )
  ).toEqual(
    [1, 2, 3].map((n) => ({
      id: `${id}-${n}`,
      discordId: "1",
      name: "White",
      avatar: null,
      text: `Message ${n}`,
      createdAt: true,
      editedAt: null,
      plyIndex: n === 1 ? null : n,
      via: n === 3 ? "app" : "discord",
      // Mirrored before takBot stored these
      content: null,
      mentions: { users: {}, roles: {}, channels: {} },
      replyTo: null,
      images: [],
    }))
  );
  expect(await chatListeners(page)).toEqual([`chat:${id}`]);

  await seedChat(id, { id: `${id}-4`, text: "Message 4" });
  await expectChat(page, ["Message 1", "Message 2", "Message 3", "Message 4"]);

  await seedChat(id, {
    id: second,
    text: "Edited",
    createdAt: times[1],
    editedAt: new Date(),
  });
  await expectChat(page, ["Message 1", "Edited", "Message 3", "Message 4"]);
  expect(
    await page.evaluate(
      () =>
        window.app.$store.getters["online/chatMessages"][1].editedAt instanceof
        Date
    )
  ).toBe(true);

  await deleteChat(first);
  await expectChat(page, ["Edited", "Message 3", "Message 4"]);
});

test("a message's raw text, mentions, reply and images reach the store", async ({
  page,
}) => {
  const id = await seedGame();
  const now = Date.now();
  const replyTo = { id: `${id}-0`, discordId: "2", name: "Black", text: "Hi" };
  const images = [
    {
      id: "5",
      name: "board.png",
      contentType: "image/png",
      width: 400,
      height: 300,
      spoiler: false,
      link: "https://example.com/board.png",
      url: null,
    },
  ];
  const messages = [
    {
      content: "**Hi** <@2> in <#9>",
      mentions: { users: { 2: "Black" }, channels: { 9: "games" } },
      replyTo,
    },
    // Only an image, answering what's been deleted
    { content: "", replyTo: { id: `${id}-0`, gone: true }, images },
  ];
  for (const [i, message] of messages.entries()) {
    await seedChat(id, {
      id: `${id}-${i + 1}`,
      text: "Hi @Black in #games",
      createdAt: new Date(now + i * 1000),
      ...message,
    });
  }
  await openApp(page);
  await openGame(page, id);

  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (window.app.$store.state.online.chat?.messages || []).map(
            ({ content, mentions, replyTo, images }) => ({
              content,
              mentions,
              replyTo,
              images,
            })
          )
        ),
      { timeout: TIMEOUT }
    )
    .toEqual([
      {
        content: "**Hi** <@2> in <#9>",
        mentions: {
          users: { 2: "Black" },
          roles: {},
          channels: { 9: "games" },
        },
        replyTo,
        images: [],
      },
      {
        content: "",
        mentions: { users: {}, roles: {}, channels: {} },
        replyTo: { id: `${id}-0`, gone: true },
        images,
      },
    ]);
});

test("another game shows only its own chat, and closing it leaves none", async ({
  page,
}) => {
  const id = await seedGame();
  await seedMessages(id);
  const other = await seedGame();
  await seedChat(other, { id: `${other}-1`, text: "Elsewhere" });
  await openApp(page);
  await openGame(page, id);
  await expectChat(page, ["Message 1", "Message 2", "Message 3"]);

  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    other
  );
  await waitForGame(page, other);
  await expectChat(page, ["Elsewhere"]);
  // The first game is only followed in the background now
  expect(await chatListeners(page)).toEqual([`chat:${other}`]);

  await page.evaluate(() => window.app.$store.dispatch("game/REMOVE_GAME", 0));
  await waitForGame(page, id);
  await expectChat(page, ["Message 1", "Message 2", "Message 3"]);
  await page.evaluate(() => window.app.$store.dispatch("game/REMOVE_GAME", 0));
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.online.chat), {
      timeout: TIMEOUT,
    })
    .toBeNull();
  expect(await chatListeners(page)).toEqual([]);
});

for (const [who, expected, enter, options] of [
  ["a connected player", true, signInConnected],
  [
    "a connected spectator",
    true,
    async (page) => {
      await signInConnected(page);
    },
  ],
  ["someone signed out", false, openApp],
  [
    "a player of a game whose thread is gone",
    false,
    signInConnected,
    { discord: { ...THREAD, exists: false } },
  ],
  [
    "a player of a game another took over from",
    false,
    signInConnected,
    { nextGameId: "1234" },
  ],
]) {
  test(`${who} ${expected ? "can" : "can't"} chat`, async ({ page }) => {
    const discordId = (await enter(page)) || "1";
    const id = await seedGame(discordId, options);
    await seedChat(id, { id: `${id}-1`, text: "Hello" });
    await openGame(page, id);
    // Everyone signed in reads it, whoever can send
    await expectChat(page, ["Hello"]);
    await expect.poll(() => canChat(page), { timeout: TIMEOUT }).toBe(expected);
    expect(
      await page.evaluate(() => window.app.$store.getters["online/nextGameId"])
    ).toBe(options?.nextGameId || null);
  });
}

test("sending asks takBot, and a refusal is passed on", async ({ page }) => {
  const discordId = await signInConnected(page);
  const id = await seedGame(discordId);
  await openGame(page, id);
  await expect.poll(() => canChat(page), { timeout: TIMEOUT }).toBe(true);
  const requestsFor = async () =>
    (await pendingRequests()).filter((request) => request.gameId === id);

  await page.evaluate(() => {
    window.takbotTimeout = 60000;
    window.sent = null;
    window.app.$store.dispatch("online/SEND_CHAT", "  hi  ").then(
      () => (window.sent = "done"),
      (error) => (window.sent = error.message)
    );
  });
  await expect
    .poll(async () => (await requestsFor()).length, { timeout: TIMEOUT })
    .toBe(1);
  const [request] = await requestsFor();
  expect(request).toMatchObject({
    type: "chat",
    gameId: id,
    discordId,
    payload: { text: "hi" },
  });
  expect(request.payload).toEqual({ text: "hi" });

  stopTakbot = answerRequests((pending) =>
    pending.id === request.id
      ? { status: "rejected", reason: "Slow down" }
      : null
  );
  await expect
    .poll(() => page.evaluate(() => window.sent), { timeout: TIMEOUT })
    .toBe("Slow down");
  // It would arrive through the listener, had takBot posted it
  expect(await chatTexts(page)).toEqual([]);
});

//#region The Chat tab

const chat = (page) => page.locator('[data-test="discord-chat"]');
const input = (page) => page.locator('textarea[data-test="chat-input"]');
const message = (page, text) =>
  chat(page).locator(".q-message", { hasText: text });
const unreadDot = (page) => page.locator('[data-test="chat-unread"]');

const dispatchUI = (page, setting) =>
  page.evaluate(
    (setting) => window.app.$store.dispatch("ui/SET_UI", setting),
    setting
  );

const showPanel = (page) => dispatchUI(page, ["showText", true]);

async function openChat(page) {
  await showPanel(page);
  await page.locator('#right-drawer [data-test="chat"]').click();
  await expect(chat(page)).toBeVisible({ timeout: TIMEOUT });
}

const times = (page) => chat(page).locator('[data-test="chat-time"]');

const chatRequests = async (gameId) =>
  (await pendingRequests()).filter((request) => request.gameId === gameId);

/** A connected player's own game, with its chat open */
async function openOwnChat(page) {
  const discordId = await signInConnected(page);
  const id = await seedGame(discordId);
  await openGame(page, id);
  await openChat(page);
  await expect(input(page)).toBeVisible({ timeout: TIMEOUT });
  return { id, discordId };
}

test("a mirrored game's Chat tab shows the thread", async ({ page }) => {
  const id = await seedGame();
  const now = Date.now();
  for (const [n, name] of [
    [2, "Bob"],
    [1, "Alice"],
    [3, "Carol"],
  ]) {
    await seedChat(id, {
      id: `${id}-${n}`,
      discordId: String(n),
      name,
      text: `Message ${n}`,
      createdAt: new Date(now - 100000 + n * 1000),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);

  await expect(chat(page).locator('[data-test="chat-name"]')).toHaveText(
    ["Alice", "Bob", "Carol"],
    { timeout: TIMEOUT }
  );
  await expect(chat(page).locator(".q-message-text")).toContainText([
    "Message 1",
    "Message 2",
    "Message 3",
  ]);
  await expect(chat(page).locator(".player-avatar img")).toHaveCount(3);
  // Seats take their colour, and anyone else is neutral
  await expect(
    message(page, "Message 1").locator(".q-message-text")
  ).toHaveClass(/text-player1/);
  await expect(
    message(page, "Message 2").locator(".q-message-text")
  ).toHaveClass(/text-player2/);
  await expect(
    message(page, "Message 3").locator(".q-message-text")
  ).toHaveClass(/text-ui/);
  await expect(
    message(page, "Message 1").locator('[data-test="chat-time"]')
  ).toContainText("ago");
});

test("an author's avatar shows, or an identicon if it fails", async ({
  page,
}) => {
  await page.route("https://cdn.test/**", (route) =>
    route.request().url().endsWith("good.png")
      ? route.fulfill({
          body: PNG,
          contentType: "image/png",
          headers: { "Access-Control-Allow-Origin": "*" },
        })
      : route.fulfill({ status: 404 })
  );
  const id = await seedGame();
  for (const [n, file] of ["good", "gone"].entries()) {
    await seedChat(id, {
      id: `${id}-${n}`,
      discordId: String(n + 5),
      avatar: `https://cdn.test/${file}.png`,
      text: `Message ${file}`,
      createdAt: new Date(Date.now() - 10000 + n * 1000),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);

  const image = (text) => message(page, text).locator(".player-avatar img");
  await expect(image("Message good")).toHaveAttribute(
    "src",
    "https://cdn.test/good.png",
    { timeout: TIMEOUT }
  );
  await expect(image("Message good")).toHaveAttribute(
    "crossorigin",
    "anonymous"
  );
  await expect(image("Message gone")).toHaveAttribute("src", /^data:image/, {
    timeout: TIMEOUT,
  });
});

test("a local game without chat has no Chat tab", async ({ page }) => {
  await openApp(page);
  await showPanel(page);
  await expect(page.locator("#right-drawer .q-tab")).not.toHaveCount(0);
  await expect(page.locator('#right-drawer [data-test="chat"]')).toHaveCount(0);
});

test("messages show who said them, edits and links", async ({ page }) => {
  const discordId = await signInConnected(page);
  const id = await seedGame(discordId);
  const now = Date.now();
  const seed = (n, data) =>
    seedChat(id, {
      id: `${id}-${n}`,
      // (too far apart to be grouped)
      createdAt: new Date(now - (7 - n) * 480000),
      ...data,
    });
  await seed(1, { discordId, text: "Mine" });
  await seed(2, { text: "Theirs", editedAt: new Date() });
  await seed(3, { text: "See https://ptn.ninja/g/1?a=b&c=d." });
  await seed(4, { text: "<b>bold</b>\nand a second line" });
  await seed(5, { text: "Read https://en.wikipedia.org/wiki/Tak_(game)" });
  await seed(6, { text: "(see https://example.com/a)" });
  await openGame(page, id);
  await openChat(page);

  await expect(message(page, "Mine")).toHaveClass(/q-message-sent/, {
    timeout: TIMEOUT,
  });
  await expect(message(page, "Theirs")).toHaveClass(/q-message-received/);
  await expect(message(page, "Theirs")).toContainText("edited");
  await expect(message(page, "Mine")).not.toContainText("edited");

  const link = message(page, "See https://ptn").locator("a");
  await expect(link).toHaveText("https://ptn.ninja/g/1?a=b&c=d");
  await expect(link).toHaveAttribute("href", "https://ptn.ninja/g/1?a=b&c=d");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");

  // A bracket is the URL's if it closes one of the URL's own
  await expect(message(page, "Read ").locator("a")).toHaveAttribute(
    "href",
    "https://en.wikipedia.org/wiki/Tak_(game)"
  );
  await expect(message(page, "(see").locator("a")).toHaveAttribute(
    "href",
    "https://example.com/a"
  );
  await expect(message(page, "(see").locator(".chat-text")).toHaveText(
    "(see https://example.com/a)"
  );

  const markup = message(page, "bold").locator(".chat-text");
  await expect(markup).toHaveText("<b>bold</b>\nand a second line", {
    useInnerText: true,
  });
  await expect(chat(page).locator("b")).toHaveCount(0);
  // None of the template's own space, which would show
  expect(await markup.evaluate((el) => el.textContent)).toBe(
    "<b>bold</b>\nand a second line"
  );
});

/** A game's chat holding one message, and that message's text on the page */
async function openMessage(page, data, options = {}) {
  const id = await seedGame("1", options);
  await seedChat(id, { id: `${id}-1`, ...data });
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  const text = chat(page).locator(".chat-text");
  await expect(text).toHaveCount(1, { timeout: TIMEOUT });
  return text;
}

/**
 * Answer for Discord's custom emoji, with an image or as if there were none.
 * Returns the addresses asked for
 */
async function routeEmoji(page, exists = true) {
  const requests = [];
  await page.route("https://cdn.discordapp.com/**", (route) => {
    requests.push(route.request().url());
    return exists
      ? route.fulfill({
          body: PNG,
          contentType: "image/png",
          headers: { "Access-Control-Allow-Origin": "*" },
        })
      : route.fulfill({ status: 404 });
  });
  return requests;
}

test("formatting is drawn", async ({ page }) => {
  await routeEmoji(page, false);
  const text = await openMessage(page, {
    text: "plain",
    content: [
      "# Heading",
      "**bold** *italic* __underline__ ~~strike~~ `code` ||spoiler||",
      "> quote",
      "```js\nblock\n```",
      "[link](https://example.com/a) **bold *both***",
      "<t:1700000000> <:tak:5> <@2> @everyone",
    ].join("\n"),
    mentions: { users: { 2: "Black" } },
  });
  for (const [mark, content] of [
    ["heading", "Heading"],
    ["italic", ["italic", "both"]],
    ["bold", ["bold", "bold both"]],
    ["underline", "underline"],
    ["strike", "strike"],
    ["code", "code"],
    ["spoiler", "spoiler"],
    ["quote", "quote"],
    ["code-block", "block"],
    ["link", "link"],
  ]) {
    await expect(text.locator(`.chat-${mark}`)).toHaveText(content);
  }
  await expect(text).toContainText(":tak: @Black @everyone");
  await expect(text).not.toContainText("<t:");

  // A heading is as large as the text around it
  const style = (locator, name) =>
    locator.evaluate((el, name) => getComputedStyle(el)[name], name);
  const heading = text.locator(".chat-heading");
  expect(await style(heading, "fontSize")).toBe(await style(text, "fontSize"));
  expect(Number(await style(heading, "fontWeight"))).toBeGreaterThan(400);
});

test("a spoiler hides until pressed, with a click or the keyboard", async ({
  page,
}) => {
  const text = await openMessage(
    page,
    {
      text: "spoilers",
      content:
        "||one https://example.com/a|| ||two|| ||three|| ||```\nfour\n```||",
    },
    { plies: ["a1", "e5", "c3"] }
  );
  const spoilers = text.locator(".chat-spoiler");
  await expect(spoilers).toHaveCount(4);
  const shown = text.locator(".chat-spoiler--shown");
  const words = ["one", "two", "three", "four"].map((word) =>
    text.getByText(word)
  );
  for (const [i, word] of words.entries()) {
    await expect(word).toBeHidden();
    await expect(spoilers.nth(i)).toHaveAttribute("role", "button");
    await expect(spoilers.nth(i)).toHaveAttribute("tabindex", "0");
    await expect(spoilers.nth(i)).toHaveAttribute("aria-label", "Spoiler");
  }
  await expect(shown).toHaveCount(0);

  // Pressing it where its link is doesn't follow the link
  let popups = 0;
  page.on("popup", () => popups++);
  await spoilers.nth(0).click();
  await expect(shown).toHaveCount(1);
  await expect(words[0]).toBeVisible();
  await expect(text.locator("a")).toBeVisible();

  // Nor does a key reach the game, which Space would play from its start
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  const isPlaying = () =>
    page.evaluate(() => window.app.$store.state.ui.playing);
  expect(await isPlaying()).toBe(false);
  await spoilers.nth(1).press("Space");
  expect(await isPlaying()).toBe(false);
  await expect(words[1]).toBeVisible();
  await spoilers.nth(2).press("Enter");
  await expect(words[2]).toBeVisible();
  await expect(words[3]).toBeHidden();
  await spoilers.nth(3).click();
  await expect(words[3]).toBeVisible();

  // They stay so
  await spoilers.nth(1).click();
  await expect(shown).toHaveCount(4);
  await expect(text.getByRole("button")).toHaveCount(0);
  expect(popups).toBe(0);
});

test("a spoiler in a link's label is shown without following the link", async ({
  page,
}) => {
  const text = await openMessage(page, {
    text: "x",
    content: "[||label||](https://example.com/a)",
  });
  const pages = page.context().pages().length;
  // Whether each press would follow the link
  await page.evaluate(() => {
    window.followed = [];
    window.addEventListener("click", (event) => {
      window.followed.push(!event.defaultPrevented);
      event.preventDefault();
    });
  });
  const spoiler = text.locator("a .chat-spoiler");
  await spoiler.click();
  await expect(text.getByText("label")).toBeVisible();
  expect(await page.evaluate(() => window.followed)).toEqual([false]);
  // Once shown, it's the link's
  await spoiler.click();
  expect(await page.evaluate(() => window.followed)).toEqual([false, true]);
  expect(page.context().pages()).toHaveLength(pages);
});

/** A game's chat holding messages of these texts, as plain as they're raw */
async function openTexts(page, sources) {
  const id = await seedGame();
  for (const [i, source] of sources.entries()) {
    await seedChat(id, {
      id: `${id}-${i}`,
      text: source,
      content: source,
      // (too far apart to be grouped)
      createdAt: new Date(Date.now() - (sources.length - i) * 480000),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  return chat(page).locator(".chat-text");
}

test("a spoiler isn't readable before the formatting is in", async ({
  page,
}) => {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/chat-parser/, async (route) => {
    await held;
    await route.continue();
  });
  const texts = await openTexts(page, ["**plain**", "a ||secret|| b"]);
  await expect(texts).toHaveText(["**plain**", "…"], { timeout: TIMEOUT });
  await expect(chat(page)).not.toContainText("secret");
  const heights = await chat(page)
    .locator(".chat-message")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  expect(heights[1]).toBe(heights[0]);

  release();
  await expect(texts.locator(".chat-spoiler")).toHaveCount(1, {
    timeout: TIMEOUT,
  });
  await expect(texts.nth(0)).toHaveText("plain");
  await expect(texts.getByText("secret")).toBeHidden();
});

test("a spoiler is masked if the formatting can't be loaded", async ({
  page,
}) => {
  await page.route(/chat-parser/, (route) => route.abort());
  const texts = await openTexts(page, [
    "**plain**",
    "a ||secret|| b ||secret secret|| c",
    // The marks that go together aren't clear, or one has no other
    "a **||** ||secret|| **||**",
    "a `||` ||secret|| `||`",
    "a ||||secret||||",
    "a ||secret",
  ]);
  const MASK = "▮▮▮▮";
  await expect(texts).toHaveText(
    [
      "**plain**",
      `a ${MASK} b ${MASK} c`,
      `a **${MASK}`,
      `a \`${MASK}`,
      `a ${MASK}||`,
      `a ${MASK}`,
    ],
    { timeout: TIMEOUT }
  );
  await expect(chat(page)).not.toContainText("secret");
});

test("a mention shows the name it was stored with", async ({ page }) => {
  const text = await openMessage(page, {
    text: "plain",
    content: "<@2> <@!3> <@&4> <#5> @everyone @here",
    mentions: {
      users: { 2: "Black", 3: "**White**" },
      roles: { 4: "Players" },
      channels: { 5: "tak-talk" },
    },
  });
  const mentions = text.locator(".chat-mention");
  await expect(mentions).toHaveText([
    "@Black",
    "@**White**",
    "@Players",
    "#tak-talk",
    "@everyone",
    "@here",
  ]);
  await expect(mentions.first()).toHaveCSS("font-weight", "400");
});

test("a mention of me stands out; someone else's doesn't", async ({ page }) => {
  const discordId = await signInConnected(page);
  const id = await seedGame(discordId);
  await seedChat(id, {
    id: `${id}-1`,
    text: "plain",
    // A role that happens to have my id isn't me
    content: `<@${discordId}> <@2> <@&${discordId}>`,
    mentions: {
      users: { [discordId]: "Me", 2: "Black" },
      roles: { [discordId]: "Players" },
    },
  });
  await openGame(page, id);
  await openChat(page);
  const mentions = chat(page).locator(".chat-mention");
  await expect(mentions).toHaveText(["@Me", "@Black", "@Players"], {
    timeout: TIMEOUT,
  });
  await expect(chat(page).locator(".chat-mention--me")).toHaveText(["@Me"]);
  const [mine, other, role] = await mentions.evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).backgroundColor)
  );
  expect(mine).not.toBe(other);
  expect(role).toBe(other);
});

test("a mention with no stored name reads @unknown", async ({ page }) => {
  const text = await openMessage(page, {
    text: "plain",
    content: "<@2> <@&3> <#4>",
  });
  await expect(text.locator(".chat-mention")).toHaveText([
    "@unknown",
    "@unknown",
    "@unknown",
  ]);
  await expect(text.locator(".chat-mention--me")).toHaveCount(0);
});

test("a custom emoji is its image, with its name as the alt text", async ({
  page,
}) => {
  await routeEmoji(page);
  const text = await openMessage(page, {
    text: "plain",
    content: "Hi <:tak:5> <a:spin:6>",
  });
  const emoji = text.locator("img.chat-emoji");
  await expect(emoji).toHaveCount(2);
  for (const [i, file, name] of [
    [0, "5.webp", ":tak:"],
    [1, "6.gif", ":spin:"],
  ]) {
    for (const [attribute, value] of [
      ["src", `https://cdn.discordapp.com/emojis/${file}?size=48`],
      ["alt", name],
      ["title", name],
      ["crossorigin", "anonymous"],
      ["referrerpolicy", "no-referrer"],
      ["loading", "lazy"],
    ]) {
      await expect(emoji.nth(i)).toHaveAttribute(attribute, value);
    }
    await expect
      .poll(() => emoji.nth(i).evaluate((el) => el.naturalWidth))
      .toBe(1);
  }
  await expect(text).not.toHaveClass(/chat-text--jumbo/);
});

test("an emoji that fails to load falls back to its name", async ({ page }) => {
  const requests = await routeEmoji(page, false);
  const texts = await openTexts(page, ["Hi <:tak:5>, <:tak:5>", "<:tak:5> 🙂"]);
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  await expect(texts).toHaveText(["Hi :tak:, :tak:", ":tak: 🙂"], {
    timeout: TIMEOUT,
  });
  await expect(texts.locator("img")).toHaveCount(0);
  // Its name isn't drawn as large as an emoji alone would be
  await expect(texts.nth(1)).not.toHaveClass(/chat-text--jumbo/);
});

test("a message of only emoji is drawn larger", async ({ page }) => {
  await routeEmoji(page);
  const texts = await openTexts(page, ["<:tak:5> 🙂", "Hi <:tak:5> 🙂"]);
  const emoji = texts.locator("img.chat-emoji");
  await expect(emoji).toHaveCount(2, { timeout: TIMEOUT });
  await expect(texts.nth(0)).toHaveClass(/chat-text--jumbo/);
  await expect(texts.nth(1)).not.toHaveClass(/chat-text--jumbo/);
  await expect(emoji.nth(0)).toHaveAttribute("src", /\/5\.webp\?size=96$/);
  await expect(emoji.nth(1)).toHaveAttribute("src", /\/5\.webp\?size=48$/);
  const sizes = await emoji.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().height)
  );
  expect(sizes[0]).toBeGreaterThan(sizes[1] * 1.5);
  const fonts = await texts.evaluateAll((els) =>
    els.map((el) => parseFloat(getComputedStyle(el).fontSize))
  );
  expect(fonts[0]).toBeGreaterThan(fonts[1] * 1.5);
});

test("a spoiler hides its mentions and emoji, which load once it's pressed", async ({
  page,
}) => {
  const requests = await routeEmoji(page);
  const text = await openMessage(page, {
    text: "plain",
    content: "<:tak:5> ||<@2> **<:spin:6>** x||",
    mentions: { users: { 2: "Black" } },
  });
  const mention = text.locator(".chat-mention");
  await expect(mention).toBeHidden();
  await expect.poll(() => requests).toEqual([expect.stringContaining("/5.")]);
  await expect(text.locator("img")).toHaveCount(1);
  const spoiler = text.locator(".chat-spoiler");
  const width = () =>
    spoiler.evaluate((el) => el.getBoundingClientRect().width);
  const hiddenWidth = await width();

  await spoiler.click();
  await expect(mention).toBeVisible();
  await expect(spoiler.locator("img.chat-emoji")).toBeVisible();
  await expect
    .poll(() => requests)
    .toEqual([expect.stringContaining("/5."), expect.stringContaining("/6.")]);
  // Nothing moves
  expect(await width()).toBeCloseTo(hiddenWidth, 0);
});

test.describe("in another locale", () => {
  test.use({ locale: "de-DE", timezoneId: "Europe/Berlin" });

  test("a timestamp is in the reader's locale and time", async ({ page }) => {
    const text = await openMessage(page, {
      text: "plain",
      content: "At <t:1700000000:R>",
    });
    const time = text.locator("time");
    await expect(time).toHaveText("14.11.2023, 23:13");
    await expect(time).toHaveAttribute(
      "title",
      /^Dienstag, 14\. November 2023.* 23:13$/
    );
  });
});

test("a code block keeps its line breaks and doesn't wrap", async ({
  page,
}) => {
  const code = `first\n  second ${"long ".repeat(100)}end`;
  const text = await openMessage(page, {
    text: code,
    content: `\`\`\`\n${code}\n\`\`\`\nafter`,
  });
  const block = text.locator(".chat-code-block");
  await expect(block).toHaveCount(1);
  expect(await block.evaluate((el) => el.textContent)).toBe(code);
  await expect(block).toHaveCSS("white-space", "pre");
  const { scrollWidth, clientWidth } = await block.evaluate(
    ({ scrollWidth, clientWidth }) => ({ scrollWidth, clientWidth })
  );
  expect(scrollWidth).toBeGreaterThan(clientWidth);
  // It's the block that scrolls, not the list
  expect(
    await chat(page)
      .locator(".scroll")
      .evaluate((el) => el.scrollWidth - el.clientWidth)
  ).toBe(0);
  // The line break that ends it doesn't leave an empty line
  expect(await text.evaluate((el) => el.lastChild.textContent)).toBe("after");
});

test("a masked link shows its label and goes to its address in a new tab", async ({
  page,
}) => {
  const url = "https://example.com/a?b=c";
  const text = await openMessage(page, {
    text: url,
    content: `See [the **label**](${url})`,
  });
  const link = text.locator("a.chat-link");
  await expect(link).toHaveText("the label");
  await expect(text).toHaveText("See the label");
  await expect(link).toHaveAttribute("href", url);
  await expect(link).toHaveAttribute("title", url);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
});

test("a masked link labelled with another address isn't a link", async ({
  page,
}) => {
  const content = "[https://ptn.ninja](https://example.com/a)";
  const text = await openMessage(page, { text: content, content });
  await expect(text).toHaveText(content);
  await expect(text.locator("a")).toHaveCount(0);
});

test("markup in a message stays text", async ({ page }) => {
  let dialogs = 0;
  page.on("dialog", (dialog) => {
    dialogs++;
    dialog.dismiss();
  });
  const sources = [
    "<img src=x onerror=alert(1)>",
    "[x](javascript:alert(1))",
    // Says when the formatting is in
    "**drawn**",
  ];
  const id = await seedGame();
  for (const [i, source] of sources.entries()) {
    await seedChat(id, {
      id: `${id}-${i}`,
      text: source,
      content: source,
      createdAt: new Date(Date.now() - 10000 + i * 1000),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  const texts = chat(page).locator(".chat-text");
  await expect(texts).toHaveText([sources[0], sources[1], "drawn"], {
    timeout: TIMEOUT,
  });
  await expect(texts.locator("img, a")).toHaveCount(0);
  expect(dialogs).toBe(0);
});

test("a message from before formatting looks as it did", async ({ page }) => {
  const source = "**See** https://ptn.ninja/g/1?a=b&c=d.\n||this||";
  const text = await openMessage(page, { text: source });
  const link = text.locator("a");
  await expect(link).toHaveText("https://ptn.ninja/g/1?a=b&c=d");
  await expect(link).toHaveAttribute("href", "https://ptn.ninja/g/1?a=b&c=d");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(await text.evaluate((el) => el.textContent)).toBe(source);
  await expect(text.locator(":not(a)")).toHaveCount(0);
});

test("formatting that makes the chat taller leaves it at its end", async ({
  page,
}) => {
  // The parser comes once the messages are on screen as plain text
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/chat-parser/, async (route) => {
    await held;
    await route.continue();
  });
  const id = await seedGame();
  for (let i = 0; i < 20; i++) {
    await seedChat(id, {
      id: `${id}-${i}`,
      text: `Message ${i}`,
      content: `\`\`\`\nMessage ${i}\na\nb\n\`\`\``,
      createdAt: new Date(Date.now() - 60000 + i * 1000),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expect(chat(page).locator(".chat-text")).toHaveCount(20, {
    timeout: TIMEOUT,
  });
  await expect(chat(page).locator(".chat-code-block")).toHaveCount(0);
  release();
  await expect(chat(page).locator(".chat-code-block")).toHaveCount(20, {
    timeout: TIMEOUT,
  });
  await expect
    .poll(() =>
      chat(page)
        .locator(".scroll")
        .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
    )
    .toBeLessThanOrEqual(1);
});

test("an edited message says so at the end of its last line", async ({
  page,
}) => {
  const id = await seedGame();
  for (const [i, editedAt] of [null, new Date()].entries()) {
    await seedChat(id, {
      id: `${id}-${i}`,
      text: "Hello",
      content: "**Hello**",
      editedAt,
      // (too far apart to be grouped)
      createdAt: new Date(Date.now() - (2 - i) * 480000),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  const messages = chat(page).locator(".chat-message");
  await expect(messages.locator(".chat-bold")).toHaveCount(2, {
    timeout: TIMEOUT,
  });
  const mark = messages.nth(1).locator(".chat-edited");
  await expect(mark).toHaveText("(edited)");
  await expect(chat(page).locator(".chat-edited")).toHaveCount(1);

  // Both at once, as the drawer may still be sliding in
  const [text, edited] = await messages
    .nth(1)
    .evaluate((el) =>
      [".chat-bold", ".chat-edited"].map((selector) =>
        el.querySelector(selector).getBoundingClientRect().toJSON()
      )
    );
  expect(edited.x).toBeGreaterThanOrEqual(text.x + text.width - 1);
  expect(edited.y).toBeGreaterThanOrEqual(text.y);
  expect(edited.y + edited.height).toBeLessThanOrEqual(
    text.y + text.height + 1
  );
  // So it takes no height
  const heights = await messages.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().height)
  );
  expect(heights[1]).toBe(heights[0]);
});

//#region Images

const COPIES = "https://firebasestorage.googleapis.com/v0/b/bucket/o/";
const images = (page) => chat(page).locator("button.chat-image");
const imageLinks = (page) => chat(page).locator(".chat-image-link");

let imageCount = 0;
/** One of a message's `images`, as takBot stores it once it's copied */
const chatImage = (data) => {
  const id = `${unique()}${imageCount++}`;
  return {
    id,
    name: "board.png",
    contentType: "image/png",
    width: 400,
    height: 300,
    spoiler: false,
    link: `https://cdn.discordapp.com/attachments/1/${id}/board.png?ex=1`,
    url: `${COPIES}chat%2F${id}?alt=media`,
    ...data,
  };
};

/**
 * Answer for the copies of images, once `held` is settled, and let nothing
 * reach Discord. Returns the addresses asked for
 */
async function routeImages(page, { exists = () => true, held = null } = {}) {
  const requests = [];
  await page.route(/^https:\/\/cdn\.discordapp\.com\//, (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.route(`${COPIES}**`, async (route) => {
    const url = route.request().url();
    requests.push(url);
    await held;
    await route.fulfill({
      ...(exists(url)
        ? { body: PNG, contentType: "image/png" }
        : { status: 404 }),
      headers: { "access-control-allow-origin": "*" },
    });
  });
  return requests;
}

const naturalWidth = (image) =>
  image.locator("img").evaluate((el) => el.naturalWidth);

const expectLoaded = (image) =>
  expect
    .poll(() => naturalWidth(image), { timeout: TIMEOUT })
    .toBeGreaterThan(0);

/** A game's chat holding one message with these images */
async function openImages(page, images, data = {}, options = {}) {
  const id = await seedGame("1", options);
  const seed = (images) =>
    seedChat(id, {
      id: `${id}-1`,
      text: images.map(({ link }) => link).join("\n"),
      content: "",
      images,
      ...data,
    });
  await seed(images);
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expect(chat(page).locator(".chat-images")).toHaveCount(1, {
    timeout: TIMEOUT,
  });
  return { id, seed };
}

test("an image shows under its message, named for its file", async ({
  page,
}) => {
  // Its address isn't in the text before the formatting is in, either
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/chat-parser/, async (route) => {
    await held;
    await route.continue();
  });
  await routeImages(page);
  const image = chatImage();
  await openImages(page, [image], {
    text: `Look at this\n${image.link}`,
    content: "**Look** at this",
  });
  const text = chat(page).locator(".chat-text");
  await expect(text).toHaveText("Look at this");
  await expect(text.locator(".chat-bold")).toHaveCount(0);
  release();
  await expect(text.locator(".chat-bold")).toHaveCount(1, { timeout: TIMEOUT });
  await expect(text).toHaveText("Look at this");
  await expect(chat(page)).not.toContainText("https://");

  await expectLoaded(images(page));
  const img = images(page).locator("img");
  for (const [attribute, value] of [
    ["src", image.url],
    ["alt", "board.png"],
    ["crossorigin", "anonymous"],
    ["referrerpolicy", "no-referrer"],
    ["loading", "lazy"],
  ]) {
    await expect(img).toHaveAttribute(attribute, value);
  }
  const { isUnder, ratio } = await images(page).evaluate((el) => {
    const { top, width, height } = el.getBoundingClientRect();
    const text = el.closest(".chat-message").querySelector(".chat-bold");
    return {
      isUnder: top >= text.getBoundingClientRect().bottom,
      ratio: width / height,
    };
  });
  expect(isUnder).toBe(true);
  expect(ratio).toBeCloseTo(4 / 3, 1);
});

test("a message of only an image has no empty text", async ({ page }) => {
  await routeImages(page);
  await openImages(page, [chatImage()]);
  await expect(images(page)).toBeVisible();
  await expect(chat(page).locator(".chat-text")).toHaveCount(0);
});

test("an image is as wide as its bubble at most, and keeps its shape", async ({
  page,
}) => {
  await page.setViewportSize({ width: 330, height: 700 });
  await routeImages(page);
  await openImages(page, [
    chatImage({ width: 1600, height: 1200 }),
    chatImage({ width: 60, height: 50 }),
    chatImage({ width: 20, height: 10 }),
  ]);
  await expect(images(page)).toHaveCount(3);
  const sizes = await images(page).evaluateAll((els) =>
    els.map((el) => {
      const list = el.closest(".scroll");
      // (the drawer may still be sliding in)
      const { offsetWidth: width, offsetHeight: height } = el;
      const bubble = el.closest(".chat-message");
      return {
        width,
        height,
        fits:
          width <= bubble.offsetWidth && list.scrollWidth === list.clientWidth,
      };
    })
  );
  expect(sizes[0].fits).toBe(true);
  expect(sizes[0].width).toBeLessThan(320);
  expect(sizes[0].width).toBeGreaterThan(100);
  expect(sizes[0].width / sizes[0].height).toBeCloseTo(4 / 3, 1);
  expect(sizes[1]).toEqual({ width: 60, height: 50, fits: true });
  // Room to press it, but the image isn't enlarged to fill that
  expect(sizes[2]).toEqual({ width: 48, height: 48, fits: true });
  await expect(images(page).nth(2).locator("img")).toHaveCSS(
    "object-fit",
    "scale-down"
  );
});

test("an edited message of only an image says so after it", async ({
  page,
}) => {
  await routeImages(page);
  await openImages(page, [chatImage()], { editedAt: new Date() });
  await expect(images(page)).toHaveCount(1);
  await expect(chat(page).locator(".chat-edited")).toHaveText("(edited)");
  const [image, mark] = await chat(page)
    .locator(".chat-message")
    .evaluate((el) =>
      [".chat-images", ".chat-edited"].map((selector) =>
        el.querySelector(selector).getBoundingClientRect().toJSON()
      )
    );
  expect(mark.top).toBeGreaterThanOrEqual(image.bottom);
});

test("the list doesn't move as an image loads", async ({ page }) => {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const requests = await routeImages(page, { held });
  const id = await seedGame();
  const now = Date.now();
  for (let i = 0; i < 20; i++) {
    await seedChat(id, {
      id: `${id}-${i}`,
      discordId: String(i),
      text: `Message ${i}`,
      createdAt: new Date(now - 60000 + i * 1000),
      ...(i > 17 && { images: [chatImage()] }),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expect(images(page)).toHaveCount(2, { timeout: TIMEOUT });
  await expect.poll(() => requests.length).toBe(2);
  // (the drawer may still be sliding in)
  await page.waitForTimeout(1000);
  const list = () =>
    chat(page)
      .locator(".scroll")
      .evaluate((el) => ({
        height: el.scrollHeight,
        isAtEnd: el.scrollHeight - el.scrollTop - el.clientHeight <= 1,
      }));
  const before = await list();
  expect(before.isAtEnd).toBe(true);
  expect(await naturalWidth(images(page).nth(1))).toBe(0);
  release();
  await expectLoaded(images(page).nth(0));
  await expectLoaded(images(page).nth(1));
  expect(await list()).toEqual(before);
});

test("an image far up the list isn't fetched until it's scrolled to", async ({
  page,
}) => {
  const requests = await routeImages(page);
  const id = await seedGame();
  const now = Date.now();
  const image = chatImage();
  await Promise.all(
    Array.from({ length: 60 }, (_, i) =>
      seedChat(id, {
        id: `${id}-${i}`,
        discordId: String(i),
        text: `Message ${i}`,
        createdAt: new Date(now - 100000 + i * 1000),
        ...(!i && { images: [image] }),
      })
    )
  );
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expect(message(page, "Message 59")).toBeInViewport({
    timeout: TIMEOUT,
  });
  await expect(images(page)).toHaveCount(1);
  await page.waitForTimeout(1500);
  expect(requests).toEqual([]);
  await chat(page)
    .locator(".scroll")
    .evaluate((el) => (el.scrollTop = 0));
  await expectLoaded(images(page));
  expect(requests).toEqual([image.url]);
});

test("an image not copied yet is a link, and becomes an image when it is", async ({
  page,
}) => {
  const requests = await routeImages(page);
  const image = chatImage();
  const { seed } = await openImages(page, [{ ...image, url: null }]);
  const link = imageLinks(page);
  await expect(link).toHaveText("board.png");
  await expect(link).toHaveAttribute("href", image.link);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(images(page)).toHaveCount(0);

  await seed([image]);
  await expect(images(page)).toHaveCount(1, { timeout: TIMEOUT });
  await expectLoaded(images(page));
  await expect(link).toHaveCount(0);
  expect(requests).toEqual([image.url]);
});

test("an image that fails to load becomes a link", async ({ page }) => {
  await routeImages(page, { exists: (url) => url.includes("again") });
  const image = chatImage();
  const { seed } = await openImages(page, [image]);
  const link = imageLinks(page);
  await expect(link).toHaveText("board.png", { timeout: TIMEOUT });
  await expect(link).toHaveAttribute("href", image.url);
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(images(page)).toHaveCount(0);

  // Another address is tried afresh
  await seed([{ ...image, url: `${COPIES}again?alt=media` }]);
  await expect(images(page)).toHaveCount(1, { timeout: TIMEOUT });
  await expectLoaded(images(page));
  await expect(link).toHaveCount(0);
});

/** The ids of the images that the chat holds to be broken */
const brokenImages = (page) =>
  page.evaluate(() => {
    const find = (vm) =>
      vm.$options.name === "DiscordChat"
        ? vm
        : vm.$children.map(find).find(Boolean);
    return Object.keys(find(window.app).broken);
  });

test("an image that fails once it has left the chat is ignored", async ({
  page,
}) => {
  await routeImages(page);
  await openImages(page, [chatImage()]);
  await chat(page).evaluate((el) => el.__vue__.setBroken("gone"));
  expect(await brokenImages(page)).toEqual([]);
  await expect(images(page)).toHaveCount(1);
});

test("opening a game again covers its spoilers, and retries its broken images", async ({
  page,
}) => {
  let isUp = false;
  await routeImages(page, { exists: (url) => isUp || url.includes("fine") });
  const broken = chatImage();
  const { id } = await openImages(page, [
    broken,
    chatImage({ spoiler: true, url: `${COPIES}fine?alt=media` }),
  ]);
  const other = await seedGame();
  const covered = chat(page).locator("button.chat-image--spoiler");
  await covered.click();
  await expect(covered).toHaveCount(0);
  await expect(imageLinks(page)).toHaveCount(1, { timeout: TIMEOUT });
  expect(await brokenImages(page)).toEqual([broken.id]);

  isUp = true;
  for (const game of [other, id]) {
    await page.evaluate(
      (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
      game
    );
    await waitForGame(page, game);
  }
  await expect(images(page)).toHaveCount(2, { timeout: TIMEOUT });
  await expect(covered).toHaveCount(1);
  await expectLoaded(images(page).nth(0));
  await expect(imageLinks(page)).toHaveCount(0);
  expect(await brokenImages(page)).toEqual([]);
});

test("a spoiler image is covered, and isn't fetched, until it's pressed", async ({
  page,
}) => {
  const requests = await routeImages(page);
  const spoiler = (data) =>
    chatImage({ name: "SPOILER_board.png", spoiler: true, ...data });
  const copied = [spoiler(), spoiler()];
  const all = [...copied, spoiler({ url: null })];
  const { seed } = await openImages(
    page,
    all,
    {},
    { plies: ["a1", "e5", "c3"] }
  );
  const covered = chat(page).locator("button.chat-image--spoiler");
  await expect(covered).toHaveText(["Spoiler", "Spoiler", "Spoiler"]);
  await page.waitForTimeout(1000);
  expect(requests).toEqual([]);
  await expect(chat(page).locator(".chat-images img")).toHaveCount(0);
  await expect(chat(page)).not.toContainText("board.png");
  const sizeOf = (locator) =>
    locator.evaluate(({ offsetWidth, offsetHeight }) => ({
      offsetWidth,
      offsetHeight,
    }));
  const before = await sizeOf(images(page).nth(0));

  await covered.nth(0).click();
  await expect(covered).toHaveCount(2);
  await expectLoaded(images(page).nth(0));
  expect(requests).toEqual([copied[0].url]);
  expect(await sizeOf(images(page).nth(0))).toEqual(before);

  // Nor does a key reach the game, which Space would play from its start
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  await covered.nth(0).press("Space");
  expect(await page.evaluate(() => window.app.$store.state.ui.playing)).toBe(
    false
  );
  await expect(covered).toHaveCount(1);
  await expectLoaded(images(page).nth(1));
  expect(requests).toEqual(copied.map(({ url }) => url));

  // One that wasn't copied is a link under its cover
  await covered.press("Enter");
  await expect(covered).toHaveCount(0);
  await expect(imageLinks(page)).toHaveAttribute("href", all[2].link);

  // They stay so when the message is stored again
  await seed([...copied, { ...all[2], url: `${COPIES}third?alt=media` }]);
  await expect(images(page)).toHaveCount(3, { timeout: TIMEOUT });
  await expect(covered).toHaveCount(0);
});

test("an image's address is followed only if it's safe to", async ({
  page,
}) => {
  const requests = await routeImages(page);
  const script = "javascript:alert(1)";
  const http = "http://example.com/a.png";
  await openImages(page, [
    chatImage({ name: "one.png", url: script, link: script }),
    chatImage({ name: "two.png", url: http, link: http }),
  ]);
  await expect(imageLinks(page)).toHaveText(["one.png", "two.png"]);
  await expect(images(page)).toHaveCount(0);
  await expect(chat(page).locator("a[href]")).toHaveCount(1);
  await expect(chat(page).locator("a[href]")).toHaveAttribute("href", http);
  expect(requests).toEqual([]);
});

test("a message from before images keeps its link", async ({ page }) => {
  const requests = await routeImages(page);
  const source = "https://cdn.discordapp.com/attachments/1/2/board.png?ex=1";
  const text = await openMessage(page, { text: source });
  await expect(text.locator("a")).toHaveAttribute("href", source);
  await expect(text).toHaveText(source);
  await expect(chat(page).locator(".chat-images")).toHaveCount(0);
  expect(requests).toEqual([]);
});

//#endregion

//#region The image viewer

const viewer = (page) => page.locator(".image-viewer");
const shown = (page) => viewer(page).locator(".viewer-image");
const place = (page) => viewer(page).locator(".viewer-position");

/** A game with moves, whose chat holds `a.png` and `b.png`, then `c.png` */
async function openGallery(page) {
  await routeImages(page);
  const id = await seedGame("1", { plies: ["a1", "e5", "c3"] });
  const now = Date.now();
  const all = ["a", "b", "c"].map((name) => chatImage({ name: `${name}.png` }));
  const seed = (n, images) =>
    seedChat(id, {
      id: `${id}-${n}`,
      content: "",
      images,
      createdAt: new Date(now - 10000 + n * 1000),
    });
  await seed(1, all.slice(0, 2));
  await seed(2, all.slice(2));
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expect(images(page)).toHaveCount(3, { timeout: TIMEOUT });
  return { id, all, seed };
}

/** Open the viewer at the nth image, and wait for it to settle */
async function openViewer(page, n) {
  await images(page).nth(n).click();
  await expect(shown(page)).toBeVisible();
  // (it scales up to its size)
  await expect(page.locator(".q-dialog__inner--animating")).toHaveCount(0);
}

const expectShown = async (page, name, position) => {
  await expect(shown(page)).toHaveAttribute("alt", name);
  await expect(place(page)).toHaveText(position);
};

/** The shown image's transform */
const view = (page) =>
  shown(page).evaluate((el) => {
    const { a, e, f } = new DOMMatrix(getComputedStyle(el).transform);
    return { scale: a, x: e, y: f };
  });

const gameState = (page) =>
  page.evaluate(() => {
    const { game, ui } = window.app.$store.state;
    return {
      isPlaying: ui.playing,
      position: JSON.parse(JSON.stringify(game.position)),
    };
  });

/** Record the game and UI actions dispatched from now on */
const recordActions = (page) =>
  page.evaluate(() => {
    window.actions = [];
    window.app.$store.subscribeAction(({ type }) => {
      if (/^(game|ui)\//.test(type)) {
        window.actions.push(type);
      }
    });
  });
const recordedActions = (page) => page.evaluate(() => window.actions);
const cancelledMoves = async (page) =>
  (await recordedActions(page)).filter((type) => type === "game/CANCEL_MOVE")
    .length;

test("pressing an image opens it in the viewer, at its place", async ({
  page,
}) => {
  const { all } = await openGallery(page);
  await openViewer(page, 1);
  await expectShown(page, "b.png", "2 / 3");
  await expect(viewer(page)).toContainText("b.png");
  for (const [attribute, value] of [
    ["src", all[1].url],
    ["crossorigin", "anonymous"],
    ["referrerpolicy", "no-referrer"],
  ]) {
    await expect(shown(page)).toHaveAttribute(attribute, value);
  }
  await expect
    .poll(() => shown(page).evaluate((el) => el.naturalWidth))
    .toBeGreaterThan(0);

  const open = viewer(page).locator("a.viewer-open");
  await expect(open).toHaveAttribute("href", all[1].url);
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(open).toHaveAttribute("rel", "noopener noreferrer");
  for (const [name, label] of [
    ["prev", "Previous"],
    ["next", "Next"],
    ["zoom-out", "Zoom Out"],
    ["zoom-level", "100%, Reset Zoom"],
    ["zoom-in", "Zoom In"],
    ["fullscreen", "Un-Maximize"],
    ["open", "Open"],
    ["close", "Close"],
  ]) {
    await expect(viewer(page).locator(`.viewer-${name}`)).toHaveAttribute(
      "aria-label",
      label
    );
  }

  await viewer(page).locator(".viewer-close").click();
  await expect(viewer(page)).toHaveCount(0);
});

test("the buttons and arrow keys step through the thread's images, round the ends", async ({
  page,
}) => {
  await openGallery(page);
  await openViewer(page, 1);
  const next = viewer(page).locator(".viewer-next");
  const previous = viewer(page).locator(".viewer-prev");
  await next.click();
  await expectShown(page, "c.png", "3 / 3");
  await next.click();
  await expectShown(page, "a.png", "1 / 3");
  await previous.click();
  await expectShown(page, "c.png", "3 / 3");
  await page.keyboard.press("ArrowRight");
  await expectShown(page, "a.png", "1 / 3");
  await page.keyboard.press("ArrowLeft");
  await expectShown(page, "c.png", "3 / 3");

  // A new one isn't zoomed
  await page.keyboard.press("+");
  expect((await view(page)).scale).toBe(1.5);
  await page.keyboard.press("ArrowLeft");
  await expectShown(page, "b.png", "2 / 3");
  expect(await view(page)).toEqual({ scale: 1, x: 0, y: 0 });

  // A swipe does it too, but not a short one
  const { x, y, width, height } = await viewer(page)
    .locator(".viewer-stage")
    .boundingBox();
  const swipe = async (distance) => {
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + distance, y + height / 2);
    await page.mouse.up();
  };
  await swipe(-50);
  await expectShown(page, "b.png", "2 / 3");
  await swipe(-70);
  await expectShown(page, "c.png", "3 / 3");
  await swipe(70);
  await expectShown(page, "b.png", "2 / 3");
});

test("the wheel, the buttons and a double-click zoom; dragging pans; the percentage resets", async ({
  page,
}) => {
  await openGallery(page);
  await openViewer(page, 0);
  const level = viewer(page).locator(".viewer-zoom-level");
  const zoomIn = viewer(page).locator(".viewer-zoom-in");
  const zoomOut = viewer(page).locator(".viewer-zoom-out");
  const unzoomed = { scale: 1, x: 0, y: 0 };
  expect(await view(page)).toEqual(unzoomed);
  await expect(zoomOut).toBeDisabled();

  await zoomIn.click();
  expect((await view(page)).scale).toBe(1.5);
  await expect(level).toHaveText("150%");
  await zoomOut.click();
  expect(await view(page)).toEqual(unzoomed);

  // About the pointer
  const { x, y, width, height } = await viewer(page)
    .locator(".viewer-stage")
    .boundingBox();
  const centre = { x: x + width / 2, y: y + height / 2 };
  await page.mouse.move(centre.x + 100, centre.y + 50);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await view(page)).scale).toBeGreaterThan(1.4);
  const wheeled = await view(page);
  expect(wheeled.x).toBeCloseTo(-100 * (wheeled.scale - 1), 0);
  expect(wheeled.y).toBeCloseTo(-50 * (wheeled.scale - 1), 0);

  await page.mouse.down();
  // Far enough to be a swipe, if it weren't zoomed
  await page.mouse.move(centre.x + 190, centre.y + 10, { steps: 3 });
  await page.mouse.up();
  const dragged = await view(page);
  expect(dragged.scale).toBe(wheeled.scale);
  expect(dragged.x).toBeCloseTo(wheeled.x + 90, 0);
  expect(dragged.y).toBeCloseTo(wheeled.y - 40, 0);
  await expectShown(page, "a.png", "1 / 3");

  await level.click();
  expect(await view(page)).toEqual(unzoomed);
  await expect(level).toHaveText("100%");

  await page.mouse.dblclick(centre.x, centre.y);
  expect((await view(page)).scale).toBe(2.5);
  await page.mouse.dblclick(centre.x, centre.y);
  expect(await view(page)).toEqual(unzoomed);

  for (const [key, scale] of [
    ["+", 1.5],
    ["=", 2.25],
    ["-", 1.5],
    ["0", 1],
  ]) {
    await page.keyboard.press(key);
    expect((await view(page)).scale).toBeCloseTo(scale, 5);
  }
});

test("Escape closes it, and the game hasn't moved", async ({ page }) => {
  await openGallery(page);
  // Space would play it from here
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  const before = await gameState(page);
  expect(before.isPlaying).toBe(false);
  // At once, as it's still opening
  await images(page).nth(1).click();
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowRight", "Space"]) {
    await page.keyboard.press(key);
  }
  await expectShown(page, "c.png", "3 / 3");
  expect(await gameState(page)).toEqual(before);

  // Nor does Space play it after a button was clicked, or pressed with a key
  const zoomIn = viewer(page).locator(".viewer-zoom-in");
  await zoomIn.click();
  await page.keyboard.press("Space");
  expect((await view(page)).scale).toBe(1.5);
  await zoomIn.press("Space");
  await expect.poll(async () => (await view(page)).scale).toBe(2.25);
  await zoomIn.press("Enter");
  await expect.poll(async () => (await view(page)).scale).toBe(3.375);
  expect(await gameState(page)).toEqual(before);

  await recordActions(page);
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  expect(await cancelledMoves(page)).toBe(0);
  expect(await gameState(page)).toEqual(before);
});

test("Escape held down past the viewer closing isn't the game's", async ({
  page,
}) => {
  await openGallery(page);
  await recordActions(page);
  const hold = async () => {
    await openViewer(page, 1);
    await page.keyboard.down("Escape");
    await expect(viewer(page)).toHaveCount(0);
    await page.waitForTimeout(500);
  };
  await hold();
  for (let i = 0; i < 3; i++) {
    // (a repeat, as it's still down)
    await page.keyboard.down("Escape");
  }
  expect(await cancelledMoves(page)).toBe(0);
  await page.keyboard.up("Escape");
  await page.keyboard.press("Escape");
  await expect.poll(() => cancelledMoves(page)).toBe(1);

  // Nor is it waited for once the window has lost the focus, and the keyup
  await hold();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.down("Escape");
  await expect.poll(() => cancelledMoves(page)).toBe(2);
});

test("a hotkey with a modifier is the browser's, not the game's", async ({
  page,
}) => {
  await openGallery(page);
  // From the middle, there's somewhere to go either way
  await page.evaluate(() =>
    window.app.$store.dispatch("game/PREV", { half: false })
  );
  const before = await gameState(page);
  await openViewer(page, 1);
  await page.keyboard.press("+");
  await recordActions(page);
  for (const key of [
    "Control+ArrowLeft",
    "Control+ArrowRight",
    "Control+ArrowUp",
    "Control+z",
    "Control+Shift+z",
    "Alt+\\",
    "Control+g",
  ]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(200);
    expect.soft(await recordedActions(page), key).toEqual([]);
    await page.evaluate(() => (window.actions = []));
  }
  expect.soft(await gameState(page)).toEqual(before);
  await expect.soft(page.locator(".q-dialog")).toHaveCount(1);

  // The browser's zoom and the like still work, and the viewer's don't
  const isLeft = await page.evaluate(() =>
    ["0", "-", "r", "c"].map((key) =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
    )
  );
  expect(isLeft).toEqual([true, true, true, true]);
  await expectShown(page, "b.png", "2 / 3");
  expect((await view(page)).scale).toBe(1.5);
});

test("the viewer and its keys go with the Chat tab", async ({ page }) => {
  await openGallery(page);
  const openTab = (tab) => dispatchUI(page, ["textTab", tab]);
  const expectGameKeys = async () => {
    const before = await gameState(page);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => gameState(page)).not.toEqual(before);
  };
  await openViewer(page, 1);
  await openTab("notes");
  await expect(viewer(page)).toHaveCount(0);
  await expectGameKeys();

  // Also as it's closing
  await openTab("chat");
  await openViewer(page, 1);
  await page.keyboard.press("Escape");
  await openTab("notes");
  await page.waitForTimeout(500);
  await expectGameKeys();
});

test("a drag ends even if its end isn't heard", async ({ page }) => {
  await openGallery(page);
  await openViewer(page, 0);
  await page.keyboard.press("+");
  const stage = viewer(page).locator(".viewer-stage");
  const { x, y, width, height } = await stage.boundingBox();
  const press = async () => {
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await expect(stage).toHaveClass(/panning/);
  };
  const still = { scale: 1.5, x: 0, y: 0 };

  await press();
  // (which it's captured with)
  await page.mouse.move(x + width / 2 + 10, y + height / 2);
  await stage.evaluate((el) => el.releasePointerCapture(1));
  await page.mouse.move(x + width / 2 + 40, y + height / 2, { steps: 2 });
  expect.soft(await view(page)).toEqual({ ...still, x: 10 });
  await expect.soft(stage).not.toHaveClass(/panning/);
  await page.mouse.up();
  await page.keyboard.press("0");
  await page.keyboard.press("+");

  // The button was let go where the page couldn't hear it
  await press();
  await stage.evaluate((el) =>
    el.dispatchEvent(
      new PointerEvent("pointermove", {
        pointerId: 1,
        pointerType: "mouse",
        buttons: 0,
        clientX: 10,
        clientY: 10,
        bubbles: true,
      })
    )
  );
  expect.soft(await view(page)).toEqual(still);
  await expect.soft(stage).not.toHaveClass(/panning/);
});

test("an image that fails in the viewer leaves it, and is a link in the chat", async ({
  page,
}) => {
  const lost = chatImage({ name: "lost.png" });
  const fine = chatImage({ name: "fine.png" });
  const requests = await routeImages(page, {
    exists: (url) => url !== lost.url,
  });
  const id = await seedGame();
  const now = Date.now();
  await Promise.all(
    Array.from({ length: 60 }, (_, i) =>
      seedChat(id, {
        id: `${id}-${i}`,
        discordId: String(i),
        text: `Message ${i}`,
        createdAt: new Date(now - 100000 + i * 1000),
        ...(!i && { images: [lost] }),
        ...(i === 59 && { images: [fine] }),
      })
    )
  );
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expect(images(page)).toHaveCount(2, { timeout: TIMEOUT });
  await expect(images(page).nth(1)).toBeInViewport();
  await openViewer(page, 1);
  await expectShown(page, "fine.png", "2 / 2");
  // Too far up the chat to have been fetched there
  expect(requests).not.toContain(lost.url);

  await page.keyboard.press("ArrowLeft");
  await expect(place(page)).toHaveCount(0, { timeout: TIMEOUT });
  await expect(shown(page)).toHaveAttribute("alt", "fine.png");
  await expect(imageLinks(page)).toHaveText("lost.png");
  expect(await brokenImages(page)).toEqual([lost.id]);
});

test("Escape closes only a menu that's open over the viewer", async ({
  page,
}) => {
  await openGallery(page);
  await openViewer(page, 1);
  await page.evaluate(() => {
    const find = (vm) =>
      vm.$options.name === "ShareButton"
        ? vm
        : vm.$children.map(find).find(Boolean);
    find(window.app).$el.click();
  });
  await expect(page.locator(".q-menu")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".q-menu")).toHaveCount(0);
  await expectShown(page, "b.png", "2 / 3");
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
});

test("typing a hotkey's letter does nothing to the game or its dialogs", async ({
  page,
}) => {
  await openGallery(page);
  await openViewer(page, 1);
  await recordActions(page);
  const address = page.url();
  for (const key of [
    ..."abcdehilmnopqrsvwx123`[];/\\'",
    ...["Shift+E", "Shift+M", "Shift+T", "Shift+A", "Shift+W"],
    ...["Enter", "Delete", "Backspace", "ArrowUp", "ArrowDown"],
  ]) {
    await page.keyboard.press(key);
  }
  await page.waitForTimeout(500);
  expect(await recordedActions(page)).toEqual([]);
  expect(page.url()).toBe(address);
  await expect(page.locator(".q-dialog")).toHaveCount(1);
  await expectShown(page, "b.png", "2 / 3");
});

test("after it closes, the arrow keys move through the game again", async ({
  page,
}) => {
  await openGallery(page);
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  const before = await gameState(page);
  await openViewer(page, 1);
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => gameState(page)).not.toEqual(before);
});

test("one image has no arrows or place", async ({ page }) => {
  await routeImages(page);
  await openImages(page, [chatImage()]);
  await openViewer(page, 0);
  await expect(viewer(page).locator(".viewer-zoom-in")).toHaveCount(1);
  await expect(place(page)).toHaveCount(0);
  await expect(viewer(page).locator(".viewer-prev, .viewer-next")).toHaveCount(
    0
  );
  await page.keyboard.press("ArrowRight");
  await expect(shown(page)).toHaveAttribute("alt", "board.png");
});

test("an image arriving doesn't change the one shown; that one deleted shows its neighbour; the last deleted closes it", async ({
  page,
}) => {
  const { id, all, seed } = await openGallery(page);
  await openViewer(page, 1);
  await page.keyboard.press("+");
  // One before it
  await seed(0, [chatImage({ name: "new.png" })]);
  await expect(place(page)).toHaveText("3 / 4", { timeout: TIMEOUT });
  await expectShown(page, "b.png", "3 / 4");
  expect((await view(page)).scale).toBe(1.5);

  await seed(1, [all[0]]);
  await expect(place(page)).toHaveText("3 / 3", { timeout: TIMEOUT });
  await expectShown(page, "c.png", "3 / 3");
  expect((await view(page)).scale).toBe(1);

  // The last of them, so the one before it
  await deleteChat(`${id}-2`);
  await expect(place(page)).toHaveText("2 / 2", { timeout: TIMEOUT });
  await expectShown(page, "a.png", "2 / 2");

  await deleteChat(`${id}-0`);
  await expect(place(page)).toHaveCount(0, { timeout: TIMEOUT });
  await expect(shown(page)).toHaveAttribute("alt", "a.png");
  await deleteChat(`${id}-1`);
  await expect(viewer(page)).toHaveCount(0, { timeout: TIMEOUT });
});

test("a covered spoiler isn't in the gallery until it's uncovered", async ({
  page,
}) => {
  await routeImages(page);
  await openImages(page, [
    chatImage({ name: "a.png" }),
    chatImage({ name: "b.png", spoiler: true }),
    chatImage({ name: "c.png" }),
  ]);
  await openViewer(page, 2);
  await expectShown(page, "c.png", "2 / 2");
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);

  // Which a first press does, and a second opens it
  await images(page).nth(1).click();
  await expect(chat(page).locator(".chat-image--spoiler")).toHaveCount(0);
  await expect(viewer(page)).toHaveCount(0);
  await openViewer(page, 1);
  await expectShown(page, "b.png", "2 / 3");
});

test("an image that failed is in the gallery once it loads", async ({
  page,
}) => {
  await routeImages(page, { exists: (url) => !url.includes("lost") });
  const fine = chatImage({ name: "a.png" });
  const lost = chatImage({ name: "b.png", url: `${COPIES}lost?alt=media` });
  const { seed } = await openImages(page, [fine, lost]);
  await expect(imageLinks(page)).toHaveCount(1, { timeout: TIMEOUT });
  await openViewer(page, 0);
  await expect(place(page)).toHaveCount(0);

  await seed([fine, { ...lost, url: `${COPIES}found?alt=media` }]);
  await expect(place(page)).toHaveText("1 / 2", { timeout: TIMEOUT });
  await page.keyboard.press("ArrowRight");
  await expectShown(page, "b.png", "2 / 2");
});

test("another game opening closes the viewer", async ({ page }) => {
  await openGallery(page);
  const other = await seedGame();
  await seedChat(other, {
    id: `${other}-1`,
    content: "",
    images: [chatImage()],
  });
  await openViewer(page, 1);
  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    other
  );
  await waitForGame(page, other);
  await expect(images(page)).toHaveCount(1, { timeout: TIMEOUT });
  await expect(viewer(page)).toHaveCount(0);
});

test("the viewer closes even if the other game's images are there at once", async ({
  page,
}) => {
  await openGallery(page);
  await openViewer(page, 1);
  await page.evaluate((image) => {
    const { commit, getters, state } = window.app.$store;
    const [message] = getters["online/chatMessages"];
    const id = `${state.game.config.id}-other`;
    // (before the page is next drawn)
    commit("game/SET_CONFIG", { ...state.game.config, id });
    commit("online/SET_CHAT", {
      gameId: id,
      isSynced: true,
      messages: [{ ...message, id: `${id}-1`, images: [image] }],
    });
  }, chatImage({ name: "other.png" }));
  await expect(images(page)).toHaveCount(1);
  await expect(viewer(page)).toHaveCount(0, { timeout: 3000 });
});

test("full screen is remembered", async ({ page }) => {
  const { id } = await openGallery(page);
  const isFullScreen = () =>
    viewer(page)
      .locator(".viewer")
      .evaluate(
        (el) =>
          el.offsetWidth === window.innerWidth &&
          el.offsetHeight === window.innerHeight
      );
  await openViewer(page, 0);
  expect(await isFullScreen()).toBe(true);
  const toggle = viewer(page).locator(".viewer-fullscreen");
  await toggle.click();
  await expect.poll(isFullScreen).toBe(false);
  await expect(toggle).toHaveAttribute("aria-label", "Maximize");
  expect(
    await page.evaluate(() =>
      window.app.$q.localStorage.getItem("dialogMaximized:ImageViewer")
    )
  ).toBe(false);

  await page.reload();
  await waitForGame(page, id);
  await openChat(page);
  await expect(images(page)).toHaveCount(3, { timeout: TIMEOUT });
  await openViewer(page, 0);
  expect(await isFullScreen()).toBe(false);
});

//#endregion

//#region What a reply answers

const strips = (page) => chat(page).locator(".chat-reply");

/** A chat holding one reply, and its strip on the page */
async function openReply(page, replyTo) {
  await openMessage(page, { text: "I agree", replyTo });
  await expect(strips(page)).toHaveCount(1);
  return strips(page);
}

/** 40 messages of as many authors, the last of which answers the first */
async function openLongChat(page) {
  const id = await seedGame();
  const now = Date.now();
  const seed = (n, data) =>
    seedChat(id, {
      id: `${id}-${n}`,
      discordId: String(n),
      text: `Message ${n}`,
      createdAt: new Date(now - 100000 + n * 1000),
      ...data,
    });
  await Promise.all(Array.from({ length: 39 }, (_, i) => seed(10 + i)));
  await seed(49, {
    replyTo: { id: `${id}-10`, discordId: "10", name: "Black", text: "First" },
  });
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expect(strips(page)).toBeInViewport({ timeout: TIMEOUT });
  const first = chat(page).locator(`[data-chat-id="${id}-10"]`);
  await expect(first).toHaveCount(1);
  await expect(first).not.toBeInViewport();
  return { seed, first, list: chat(page).locator(".scroll") };
}

test("a reply shows who and what it answers", async ({ page }) => {
  const id = await seedGame();
  const now = Date.now();
  const texts = ["Shall we?", "One", "Two", "Three"];
  const replyTo = {
    id: `${id}-0`,
    discordId: "1",
    name: "Black",
    text: `Shall we?\n${"and so on ".repeat(11)}`,
  };
  for (const [i, text] of texts.entries()) {
    await seedChat(id, {
      id: `${id}-${i}`,
      text,
      createdAt: new Date(now + i),
      ...(i === 2 && { replyTo }),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);

  const strip = strips(page);
  await expect(strip).toHaveCount(1, { timeout: TIMEOUT });
  await expect(strip).toHaveText(/^Replying to Black\s+Shall we\?\s+and so on/);
  await expect(strip.locator("strong")).toHaveText("Black");
  await expect(strip).toHaveAttribute("role", "button");
  await expect(strip).toHaveAttribute("tabindex", "0");
  // Above its message, which is the first of a group
  const groups = chat(page).locator(".q-message");
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0).locator(".chat-text")).toHaveText(
    texts.slice(0, 2)
  );
  await expect(groups.nth(1).locator(".chat-text")).toHaveText(texts.slice(2));
  const answer = chat(page).locator(`[data-chat-id="${id}-2"]`);
  await expect(answer.locator(".chat-reply")).toHaveCount(1);
  const { isAbove, isCut, isOneLine } = await answer.evaluate((el) => {
    const strip = el.querySelector(".chat-reply");
    const { bottom, height } = strip.getBoundingClientRect();
    return {
      isAbove: bottom <= el.querySelector(".chat-text").getClientRects()[0].top,
      isCut:
        strip.scrollWidth > strip.clientWidth &&
        getComputedStyle(strip).textOverflow === "ellipsis",
      isOneLine: height < 2 * parseFloat(getComputedStyle(strip).fontSize),
    };
  });
  expect({ isAbove, isCut, isOneLine }).toEqual({
    isAbove: true,
    isCut: true,
    isOneLine: true,
  });
});

test("a reply to a deleted message says so", async ({ page }) => {
  const strip = await openReply(page, { id: "deleted", gone: true });
  await expect(strip).toHaveText("Original message was deleted");
  await expect(strip).not.toHaveAttribute("role", "button");
});

test("a reply never shows a spoiler of what it answers", async ({ page }) => {
  const id = await seedGame();
  const sources = ["a ||secret|| b", "a ||secret", "a **||** ||secret||"];
  for (const [i, text] of sources.entries()) {
    await seedChat(id, {
      id: `${id}-${i}`,
      text: "I agree",
      createdAt: new Date(Date.now() + i),
      replyTo: { id: `${id}-x`, discordId: "2", name: "Black", text },
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expect(strips(page)).toHaveText(
    ["a ▮▮▮▮ b", "a ▮▮▮▮", "a **▮▮▮▮"].map(
      (text) => `Replying to Black ${text}`
    ),
    { timeout: TIMEOUT }
  );
  expect(await chat(page).innerHTML()).not.toContain("secret");
});

for (const [how, press] of [
  ["pressing the strip", (strip) => strip.click()],
  ["Enter on the strip", (strip) => strip.press("Enter")],
  ["Space on the strip", (strip) => strip.press("Space")],
]) {
  test(`${how} scrolls to the answered message and marks it`, async ({
    page,
  }) => {
    const { first, list } = await openLongChat(page);
    await press(strips(page));
    await expect(first).toBeInViewport();
    await expect(first).toHaveClass(/chat-highlight/);
    await expect(chat(page).locator(".chat-highlight")).toHaveCount(1);
    // A first message can't be any nearer the middle
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
    await page.waitForTimeout(2000);
    await expect(first).not.toHaveClass(/chat-highlight/, { timeout: 1 });
    await expect(first).toBeInViewport();
  });
}

test("Enter and Space on a strip don't reach the game", async ({ page }) => {
  const id = await seedGame("1", { plies: ["a1", "e5", "c3"] });
  await seedChat(id, { id: `${id}-1`, text: "Shall we?" });
  await seedChat(id, {
    id: `${id}-2`,
    text: "I agree",
    createdAt: new Date(Date.now() + 1000),
    replyTo: {
      id: `${id}-1`,
      discordId: "1",
      name: "Black",
      text: "Shall we?",
    },
  });
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expect(strips(page)).toHaveAttribute("role", "button", {
    timeout: TIMEOUT,
  });
  // Space would play it from its start
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  const gameState = () =>
    page.evaluate(() => {
      const { game, ui } = window.app.$store.state;
      return { isPlaying: ui.playing, plyID: game.position.plyID };
    });
  const before = await gameState();
  expect(before.isPlaying).toBe(false);
  for (const key of ["Space", "Enter"]) {
    await strips(page).press(key);
    expect(await gameState()).toEqual(before);
    await expect(chat(page).locator(".chat-highlight")).toHaveCount(1);
    await expect(chat(page).locator(".chat-highlight")).toHaveCount(0);
  }
});

test("a strip's cue is only for a screen reader", async ({ page }) => {
  const strip = await openReply(page, {
    id: "elsewhere",
    discordId: "2",
    name: "Black",
    text: "Long ago",
  });
  const cue = strip.getByText("Replying to");
  await expect(cue).toHaveCSS("position", "absolute");
  await expect(cue).toHaveCSS("clip-path", "inset(50%)");
});

test("the answered message is put in the middle", async ({ page }) => {
  const { seed, first, list } = await openLongChat(page);
  const answered = (await first.getAttribute("data-chat-id")).replace(
    /10$/,
    "30"
  );
  await seed(50, {
    replyTo: { id: answered, discordId: "30", name: "Black", text: "Middle" },
  });
  const strip = strips(page).filter({ hasText: "Middle" });
  await expect(strip).toBeInViewport({ timeout: TIMEOUT });
  await strip.click();
  await expect(chat(page).locator(".chat-highlight")).toHaveText(/Message 30/);
  const offset = await list.evaluate((el) => {
    const middleOf = (el) => {
      const { top, height } = el.getBoundingClientRect();
      return top + height / 2;
    };
    return middleOf(el.querySelector(".chat-highlight")) - middleOf(el);
  });
  expect(Math.abs(offset)).toBeLessThanOrEqual(2);
  // Pressing it leaves the keys to the game
  await expect(strip).not.toBeFocused();
});

test("a new message arriving doesn't pull the list back down after a jump", async ({
  page,
}) => {
  const { seed, first, list } = await openLongChat(page);
  await strips(page).click();
  await expect(first).toBeInViewport();
  await seed(50);
  await expect(message(page, "Message 50")).toHaveCount(1, {
    timeout: TIMEOUT,
  });
  await page.waitForTimeout(500);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(first).toBeInViewport();
});

test("the strip of a message that isn't loaded can't be pressed", async ({
  page,
}) => {
  const strip = await openReply(page, {
    id: "elsewhere",
    discordId: "2",
    name: "Black",
    text: "Long ago",
  });
  await expect(strip).toHaveText("Replying to Black Long ago");
  for (const attribute of ["role", "tabindex", "data-own-keys"]) {
    await expect(strip).not.toHaveAttribute(attribute, /.*/);
  }
  await strip.click();
  await expect(chat(page).locator(".chat-highlight")).toHaveCount(0);
});

//#endregion

test("one author's messages in quick succession are grouped", async ({
  page,
}) => {
  const id = await seedGame();
  // (midnight would split them)
  const day = new Date().setHours(0, 0, 0, 0) - 12 * 36e5;
  for (const [n, seconds] of [
    [1, 0],
    [2, 300],
    [3, 800],
  ]) {
    await seedChat(id, {
      id: `${id}-${n}`,
      text: `Message ${n}`,
      createdAt: new Date(day + seconds * 1000),
      editedAt: n === 1 ? new Date() : null,
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);

  await expect(chat(page).locator(".q-message-text")).toHaveCount(3, {
    timeout: TIMEOUT,
  });
  await expect(chat(page).locator(".q-message")).toHaveCount(2);
  await expect(times(page)).toHaveCount(2);
  await expect(chat(page).locator(".player-avatar")).toHaveCount(2);
  // Each still says when it was sent
  const titles = await chat(page)
    .locator(".chat-message")
    .evaluateAll((els) => els.map((el) => el.title));
  expect(new Set(titles).size).toBe(3);
  // Every edited message says so, wherever it is in its group
  const edited = message(page, "Message 1").locator(".chat-edited");
  await expect(edited).toHaveCount(1);
  await expect(edited).toBeVisible();
  await expect(edited).toHaveText(/edited/);

  // One without a header of its own says who sent it and when to a screen
  // reader, and takes no room for it
  const said = chat(page).locator('[data-test="chat-said"]');
  await expect(said).toHaveCount(1);
  await expect(said).toHaveText(`Someone, ${titles[1]}`);
  const grouped = chat(page).locator(".chat-message").nth(1);
  await expect(grouped.locator('[data-test="chat-said"]')).toHaveCount(1);
  const [first, second] = await chat(page)
    .locator(".chat-message .chat-text")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  expect(second).toBe(first);
  const { width, height } = await said.boundingBox();
  expect(Math.max(width, height)).toBeLessThanOrEqual(1);
});

test("authors without a Discord id are told apart by name", async ({
  page,
}) => {
  const discordId = null;
  // (nor is a message without one mine)
  await signInAccount(page);
  const id = await seedGame();
  const day = new Date().setHours(0, 0, 0, 0) - 12 * 36e5;
  for (const [n, name] of ["Alice", "Bob", "Bob"].entries()) {
    await seedChat(id, {
      id: `${id}-${n}`,
      discordId,
      name,
      text: `Message ${n}`,
      createdAt: new Date(day + n * 1000),
    });
  }
  await openGame(page, id);
  await openChat(page);
  await expect(chat(page).locator('[data-test="chat-name"]')).toHaveText(
    ["Alice", "Bob"],
    { timeout: TIMEOUT }
  );
  await expect(chat(page).locator(".q-message-text")).toHaveCount(3);
  await expect(chat(page).locator(".q-message-sent")).toHaveCount(0);
});

test("a move or midnight between one author's messages splits them", async ({
  page,
}) => {
  const id = await seedGame("1", { plies: ["a1", "e5"] });
  const midnight = new Date().setHours(0, 0, 0, 0) - 24 * 36e5;
  for (const [n, seconds, plyIndex] of [
    [1, -20, 0],
    [2, -10, 0],
    [3, 10, 0],
    [4, 20, 1],
  ]) {
    await seedChat(id, {
      id: `${id}-${n}`,
      text: `Message ${n}`,
      plyIndex,
      createdAt: new Date(midnight + seconds * 1000),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  await expectRows(page, ["message", "message", "a1", "message"]);
  await expect(times(page)).toHaveCount(3);
});

test("the time is beside the name, outside the bubble, even if the name is long", async ({
  page,
}) => {
  const discordId = await signInConnected(page);
  const id = await seedGame(discordId);
  for (const [n, author, name] of [
    [1, "2", "Bob"],
    [2, "3", "A_name_much_too_long_to_fit_in_the_drawer_beside_a_time"],
    [3, discordId, "Mine_is_much_too_long_to_fit_in_the_drawer_as_well"],
  ]) {
    await seedChat(id, {
      id: `${id}-${n}`,
      discordId: author,
      name,
      text: `Message ${n}`,
      createdAt: new Date(Date.now() - 10000 + n * 1000),
    });
  }
  await openGame(page, id);
  await openChat(page);
  await expect(times(page)).toHaveCount(3, { timeout: TIMEOUT });
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 700 });
    // (a phone's screen closes the panel)
    await page.waitForTimeout(500);
    await dispatchUI(page, ["showText", false]);
    await dispatchUI(page, ["showText", true]);
    await expect(message(page, "Message 3")).toBeInViewport();
    await page.waitForTimeout(500);
    for (const n of [1, 2, 3]) {
      const found = await message(page, `Message ${n}`).evaluate((el) => {
        const box = (selector) =>
          el.querySelector(selector).getBoundingClientRect();
        const time = el.querySelector('[data-test="chat-time"]');
        const [name, at, bubble, row] = [
          box('[data-test="chat-name"]'),
          time.getBoundingClientRect(),
          box(".q-message-text"),
          el.getBoundingClientRect(),
        ];
        return {
          isBeside: at.left >= name.right && at.top < name.bottom,
          isAbove: at.bottom <= bubble.top + 1,
          isInBubble: Boolean(time.closest(".q-message-text")),
          isWhole: time.scrollWidth <= time.clientWidth || !time.clientWidth,
          isInside: at.right <= row.right + 1 && name.left >= row.left - 1,
          lines: time.getClientRects().length,
        };
      });
      expect(found, `Message ${n} at ${width}px`).toEqual({
        isBeside: true,
        isAbove: true,
        isInBubble: false,
        isWhole: true,
        isInside: true,
        lines: 1,
      });
    }
  }
});

const separators = (page) => chat(page).locator('[data-test="chat-move"]');

/** The chat's rows in order: each separator's move, and "message" for others */
const expectRows = (page, rows) =>
  expect
    .poll(
      () =>
        chat(page)
          .locator('[data-test="chat-move"], .q-message')
          .evaluateAll((elements) =>
            elements.map((el) =>
              el.matches(".q-message")
                ? "message"
                : el
                    .querySelector(".ptn.ply[data-ply-text]")
                    .getAttribute("data-ply-text")
            )
          ),
      { timeout: TIMEOUT }
    )
    .toEqual(rows);

test("a separator shows the move made between messages", async ({ page }) => {
  const id = await seedGame("1", { plies: ["a1", "e5", "c3"] });
  const now = Date.now();
  for (const [n, plyIndex] of [null, null, 1, 1, 2].entries()) {
    await seedChat(id, {
      id: `${id}-${n}`,
      discordId: String(n),
      text: `Message ${n}`,
      plyIndex,
      createdAt: new Date(now - 100000 + n * 1000),
    });
  }
  await openApp(page);
  await openGame(page, id);
  await openChat(page);

  // Just before the first message said after each
  await expectRows(page, [
    "message",
    "message",
    "a1",
    "message",
    "message",
    "e5",
    "message",
  ]);
  await expect(separators(page).last().locator(".ptn.linenum")).toContainText(
    "1."
  );
});

test("the first message shows the move before it, unless there's none", async ({
  page,
}) => {
  const id = await seedGame("1", { plies: ["a1", "e5", "c3"] });
  await openApp(page);
  await openGame(page, id);
  await openChat(page);
  const now = Date.now();
  const say = (n, plyIndex) =>
    seedChat(id, {
      id: `${id}-${n}`,
      discordId: String(n),
      text: `Message ${n}`,
      plyIndex,
      createdAt: new Date(now - 100000 + n * 1000),
    });
  await say(1, 2);
  await expectRows(page, ["e5", "message"]);
  // One said before any moves
  await say(0, 0);
  await expectRows(page, ["message", "e5", "message"]);
});

test("Enter sends, and the message arrives", async ({ page }) => {
  const { id, discordId } = await openOwnChat(page);
  await expect(chat(page)).toContainText("Nothing has been said yet.");

  await input(page).fill("Hello there");
  await input(page).press("Enter");
  await expect
    .poll(async () => (await chatRequests(id)).length, { timeout: TIMEOUT })
    .toBe(1);
  expect((await chatRequests(id))[0]).toMatchObject({
    type: "chat",
    payload: { text: "Hello there" },
  });
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue("Hello there");
  // It isn't sent twice
  await input(page).press("Enter");
  await page.waitForTimeout(1000);
  expect(await chatRequests(id)).toHaveLength(1);

  stopTakbot = answerRequests((request) =>
    request.gameId === id
      ? {
          status: "done",
          apply: () =>
            seedChat(id, {
              id: `${id}-1`,
              discordId,
              text: "Hello there",
              via: "app",
            }),
        }
      : null
  );
  await expect(input(page)).toHaveValue("", { timeout: TIMEOUT });
  await expect(input(page)).toBeFocused();
  await expect(message(page, "Hello there")).toHaveCount(1, {
    timeout: TIMEOUT,
  });
  await expect(chat(page)).not.toContainText("Nothing has been said yet.");
});

test("the send button leaves the input focused, and what's typed meanwhile is kept", async ({
  page,
}) => {
  const { id } = await openOwnChat(page);
  // Whether the input ever loses focus, which would close a phone's keyboard
  await input(page).fill("Hello");
  await input(page).evaluate((el) => {
    window.blurs = 0;
    el.addEventListener("blur", () => (window.blurs += 1));
  });
  const button = chat(page).locator('[data-test="chat-send"]');
  await button.click();
  await expect
    .poll(async () => (await chatRequests(id)).length, { timeout: TIMEOUT })
    .toBe(1);
  await expect(input(page)).toBeFocused();
  // Pressed again while it's being sent
  await button.click({ force: true });
  await page.keyboard.type(" again");
  await expect(input(page)).toHaveValue("Hello again");
  await page.waitForTimeout(1000);
  expect(await chatRequests(id)).toHaveLength(1);

  stopTakbot = answerRequests((request) =>
    request.gameId === id ? { status: "done" } : null
  );
  await expect(input(page)).toHaveValue(" again", { timeout: TIMEOUT });
  await expect(input(page)).toBeFocused();
  expect(await page.evaluate(() => window.blurs)).toBe(0);
});

for (const [what, sent, edit, left] of [
  ["without the space sent after it", "Hello ", "Hello", ""],
  ["with a space before it", "Hello", " Hello there", " there"],
  ["into another message", "Hello", "Goodbye", "Goodbye"],
]) {
  test(`a message edited ${what} as it's sent leaves "${left}"`, async ({
    page,
  }) => {
    const { id } = await openOwnChat(page);
    await input(page).fill(sent);
    await input(page).press("Enter");
    await expect
      .poll(async () => (await chatRequests(id)).length, { timeout: TIMEOUT })
      .toBe(1);
    await input(page).fill(edit);
    let answers = 0;
    stopTakbot = answerRequests((request) =>
      request.gameId === id
        ? { status: "done", apply: () => (answers += 1) }
        : null
    );
    await expect(
      chat(page).locator('[data-test="chat-send"] .q-spinner')
    ).toHaveCount(0, { timeout: TIMEOUT });
    await expect(input(page)).toHaveValue(left);
    // Nothing is sent by itself
    await page.waitForTimeout(1000);
    expect(answers).toBe(1);
    expect(await chatRequests(id)).toEqual([]);
  });
}

test("a draft written after coming back to a game is kept whole", async ({
  page,
}) => {
  const { id, discordId } = await openOwnChat(page);
  const other = await seedGame(discordId);
  await page.evaluate(() => (window.takbotTimeout = 60000));
  const openAnother = async (id) => {
    await page.evaluate(
      (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
      id
    );
    await waitForGame(page, id);
    await expect(input(page)).toBeVisible({ timeout: TIMEOUT });
  };
  await input(page).fill("Hi");
  await input(page).press("Enter");
  await expect
    .poll(async () => (await chatRequests(id)).length, { timeout: TIMEOUT })
    .toBe(1);
  await openAnother(other);
  await openAnother(id);
  await input(page).fill("Hi there");

  stopTakbot = answerRequests((request) =>
    request.gameId === id ? { status: "done" } : null
  );
  await expect(
    chat(page).locator('[data-test="chat-send"] .q-spinner')
  ).toHaveCount(0, { timeout: TIMEOUT });
  await expect(input(page)).toHaveValue("Hi there");
});

test("each game knows its own message is being sent", async ({ page }) => {
  const { id, discordId } = await openOwnChat(page);
  const other = await seedGame(discordId);
  await page.evaluate(() => (window.takbotTimeout = 60000));
  const spinner = chat(page).locator('[data-test="chat-send"] .q-spinner');
  const openAnother = async (id) => {
    await page.evaluate(
      (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
      id
    );
    await waitForGame(page, id);
    await expect(input(page)).toBeVisible({ timeout: TIMEOUT });
  };
  const send = async (text, id) => {
    await input(page).fill(text);
    await input(page).press("Enter");
    await expect
      .poll(async () => (await chatRequests(id)).length, { timeout: TIMEOUT })
      .toBe(1);
  };
  await send("In the first", id);
  await expect(spinner).toHaveCount(1);
  await openAnother(other);
  await expect(spinner).toHaveCount(0);
  await send("In the second", other);
  await expect(spinner).toHaveCount(1);

  await openAnother(id);
  await expect(spinner).toHaveCount(1);
  // What's written meanwhile waits
  await input(page).fill("In the first again");
  await input(page).press("Enter");
  await page.waitForTimeout(1000);
  expect(await chatRequests(id)).toHaveLength(1);
  await expect(input(page)).toHaveValue("In the first again");

  // The second's answer doesn't end the first's wait
  let isAnswered = false;
  stopTakbot = answerRequests((request) =>
    request.gameId === other
      ? { status: "done", apply: () => (isAnswered = true) }
      : null
  );
  await expect.poll(() => isAnswered, { timeout: TIMEOUT }).toBe(true);
  await page.waitForTimeout(1000);
  await expect(spinner).toHaveCount(1);
});

test("a reply doesn't take focus back once the input is left", async ({
  page,
}) => {
  const { id } = await openOwnChat(page);
  await input(page).fill("Hello");
  await input(page).press("Enter");
  await input(page).press("Escape");
  await expect(input(page)).not.toBeFocused();
  stopTakbot = answerRequests((request) =>
    request.gameId === id ? { status: "done" } : null
  );
  await expect(input(page)).toHaveValue("", { timeout: TIMEOUT });
  await page.waitForTimeout(500);
  await expect(input(page)).not.toBeFocused();
});

test("Shift+Enter makes a new line and Esc blurs", async ({ page }) => {
  const { id } = await openOwnChat(page);
  await expect(input(page)).toHaveAttribute("maxlength", "2000");

  await input(page).fill("One");
  await input(page).press("Shift+Enter");
  await input(page).pressSequentially("Two");
  await expect(input(page)).toHaveValue("One\nTwo");
  await page.waitForTimeout(1000);
  expect(await chatRequests(id)).toEqual([]);

  await input(page).press("Escape");
  await expect(input(page)).not.toBeFocused();
});

for (const [reason, shown] of [
  ["Slow down", "You're sending messages too quickly."],
  ["Not allowed to post", "You're not allowed to post in the Discord channel."],
]) {
  test(`a message refused as "${reason}" stays in the input`, async ({
    page,
  }) => {
    const { id } = await openOwnChat(page);
    stopTakbot = answerRequests((request) =>
      request.gameId === id ? { status: "rejected", reason } : null
    );
    await input(page).fill("Too fast");
    await input(page).press("Enter");
    await expect(
      page.locator(".q-notification", { hasText: shown })
    ).toBeVisible({ timeout: TIMEOUT });
    await expect(input(page)).toHaveValue("Too fast");
    await expect(input(page)).toBeFocused();
  });
}

test("someone signed out is asked to sign in, and has no input", async ({
  page,
}) => {
  const id = await seedGame();
  await openApp(page);
  await openGame(page, id);
  await openChat(page);

  await expect(chat(page)).toContainText("Sign in with Discord to chat.");
  await expect(
    chat(page).getByRole("button", { name: "Sign in with Discord" })
  ).toBeVisible();
  await expect(input(page)).toHaveCount(0);
});

test("a locked game offers one sign-in, under its chat", async ({ page }) => {
  const id = await seedGame("1", {
    config: { discordIds: ["1", "2"], scratchboard: false },
  });
  await seedChat(id, { id: `${id}-1`, text: "Still readable" });
  await openApp(page);
  await openGame(page, id);
  await openChat(page);

  await expect(message(page, "Still readable")).toBeVisible({
    timeout: TIMEOUT,
  });
  await expectChatSignIn(page);
  await expect(input(page)).toHaveCount(0);
});

for (const [what, discord] of [
  ["a closed thread", { ...THREAD, exists: false }],
  ["a game with no thread", null],
]) {
  test(`${what} has no input`, async ({ page }) => {
    const discordId = await signInConnected(page);
    const id = await seedGame(discordId, { discord });
    await openGame(page, id);
    await openChat(page);

    await expect(chat(page)).toContainText("This thread has closed.", {
      timeout: TIMEOUT,
    });
    await expect(input(page)).toHaveCount(0);
  });
}

//#region The next game in the thread

const nextGameNotice = (page) =>
  page.locator(".q-notification", {
    hasText: "A new game has started in this thread.",
  });
const rematchNotice = (page) =>
  page.locator(".q-notification", {
    hasText: "The game is over. Play again?",
  });
const openButton = (scope) => scope.getByRole("button", { name: "Open" });
const movedOn = (page) =>
  chat(page).getByText("This thread has moved on to a new game.");

const selectorRows = (page) =>
  page.locator(".game-selector-options .game-selector-option");

/** Write a seeded game again, its thread taken over by `nextGameId` */
const moveOn = (id, nextGameId, discordId = "1", options = {}) =>
  seedTakbotGame(id, {
    config: { discordIds: [discordId, "2"] },
    discord: THREAD,
    nextGameId,
    ...options,
  });

const ENDED = { hasEnded: true, result: "1-0" };

test("a new game in the thread is offered, and opens", async ({ page }) => {
  await openApp(page);
  const id = await seedGame();
  const next = await seedGame();
  await openGame(page, id);
  await openChat(page);
  await expect(movedOn(page)).toHaveCount(0);

  await moveOn(id, next);
  await expect(nextGameNotice(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(movedOn(page)).toBeVisible();
  await openButton(nextGameNotice(page)).click();
  await waitForGame(page, next);
  await expect(movedOn(page)).toHaveCount(0);
  await expect(nextGameNotice(page)).toHaveCount(0);
});

test("a game another took over from has the next one to open, not an input", async ({
  page,
}) => {
  const discordId = await signInConnected(page);
  const next = await seedGame(discordId);
  const id = await seedGame(discordId, { nextGameId: next });
  await seedChat(id, { id: `${id}-1`, text: "Hello" });
  await openGame(page, id);
  await openChat(page);

  await expect(message(page, "Hello")).toBeVisible({ timeout: TIMEOUT });
  await expect(movedOn(page)).toBeVisible();
  await expect(input(page)).toHaveCount(0);
  await expect(nextGameNotice(page)).toBeVisible();

  await openButton(chat(page)).click();
  await waitForGame(page, next);
  await expect(nextGameNotice(page)).toHaveCount(0);
  await expect(input(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(movedOn(page)).toHaveCount(0);
});

test("someone signed out can open the next game from the chat", async ({
  page,
}) => {
  await openApp(page);
  const next = await seedGame();
  const id = await seedGame("1", { nextGameId: next });
  await openGame(page, id);
  await openChat(page);

  await expect(movedOn(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(chat(page)).not.toContainText("Sign in with Discord to chat.");
  await openButton(chat(page)).click();
  await waitForGame(page, next);
});

test("the next game's notice has buttons large enough to tap on a phone", async ({
  page,
}) => {
  await openApp(page);
  const id = await seedGame();
  await openGame(page, id);
  await page.setViewportSize({ width: 320, height: 700 });
  await moveOn(id, await seedGame());
  await expect(nextGameNotice(page)).toBeVisible({ timeout: TIMEOUT });
  await page.waitForTimeout(600);
  const buttons = await nextGameNotice(page).locator(".q-btn").all();
  expect(buttons).toHaveLength(2);
  for (const button of buttons) {
    const box = await button.boundingBox();
    const message = JSON.stringify(box);
    expect(box.height, message).toBeGreaterThanOrEqual(44);
    expect(box.width, message).toBeGreaterThanOrEqual(44);
    expect(box.x, message).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, message).toBeLessThanOrEqual(320);
  }
});

test("the next game's notice is gone on switching games", async ({ page }) => {
  await openApp(page);
  const id = await seedGame();
  const other = await seedGame();
  await openGame(page, id);
  await moveOn(id, await seedGame());
  await expect(nextGameNotice(page)).toBeVisible({ timeout: TIMEOUT });

  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    other
  );
  await waitForGame(page, other);
  await expect(nextGameNotice(page)).toHaveCount(0, { timeout: 3000 });
});

test("the next game offered again replaces its notice", async ({ page }) => {
  await openApp(page);
  const id = await seedGame();
  const other = await seedGame();
  await openGame(page, id);
  const next = await seedGame();
  await moveOn(id, next);
  await expect(nextGameNotice(page)).toBeVisible({ timeout: TIMEOUT });

  // Another game's document arrives late, so this one's next is news again
  await page.evaluate(
    async ([id, other]) => {
      const { dispatch, state } = window.app.$store;
      const { game } = state.online.currentGame;
      await dispatch("online/APPLY_REMOTE", { id: other, game: null });
      await dispatch("online/APPLY_REMOTE", { id, game });
    },
    [id, other]
  );
  await expect(nextGameNotice(page)).toHaveCount(1, { timeout: 3000 });
  await expect(nextGameNotice(page)).toBeVisible();
});

test("the next game's notice replaces the rematch notice", async ({ page }) => {
  const discordId = await signInConnected(page);
  const id = await seedGame(discordId);
  await openGame(page, id);
  await moveOn(id, null, discordId, ENDED);
  await expect(rematchNotice(page)).toBeVisible({ timeout: TIMEOUT });

  await moveOn(id, await seedGame(discordId), discordId, ENDED);
  await expect(nextGameNotice(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(rematchNotice(page)).toHaveCount(0, { timeout: 3000 });
});

/** Open a game that's being played, then leave it for another */
async function leaveGame(page, discordId, other) {
  const id = await seedGame(discordId);
  await openGame(page, id);
  await selectOpened(page, other);
  return id;
}

/** Open a game, or go back to it, as its link within the app does */
async function selectOpened(page, id) {
  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    id
  );
  await waitForGame(page, id);
}

test("going back to a game that ended and moved on offers the next, not a rematch", async ({
  page,
}) => {
  const discordId = await signInConnected(page);
  const id = await leaveGame(page, discordId, await seedGame(discordId));
  const next = await seedGame(discordId);
  await moveOn(id, next, discordId, ENDED);

  await selectOpened(page, id);
  await expect(nextGameNotice(page)).toBeVisible({ timeout: TIMEOUT });
  // (both the loaded and the followed documents have arrived)
  await page.waitForTimeout(1500);
  await expect(nextGameNotice(page)).toHaveCount(1);
  await expect(rematchNotice(page)).toHaveCount(0);

  await openButton(nextGameNotice(page)).click();
  await waitForGame(page, next);
  await expect(nextGameNotice(page)).toHaveCount(0);
});

test("going back to a game whose next is already open offers nothing", async ({
  page,
}) => {
  const discordId = await signInConnected(page);
  const next = await seedGame(discordId);
  const id = await leaveGame(page, discordId, next);
  await moveOn(id, next, discordId, ENDED);

  await selectOpened(page, id);
  await openChat(page);
  await expect(movedOn(page)).toBeVisible({ timeout: TIMEOUT });
  await page.waitForTimeout(1500);
  await expect(nextGameNotice(page)).toHaveCount(0);
  await expect(rematchNotice(page)).toHaveCount(0);
});

test("the next game is in the game selector at once, with its board", async ({
  page,
}) => {
  await openApp(page);
  // No moves have been made in it yet, so nothing has saved it since it opened
  const next = await seedGame("1", { players: ["Next1", "Next2"] });
  const id = await seedGame("1", {
    ...ENDED,
    players: ["Last1", "Last2"],
    nextGameId: next,
  });
  await openGame(page, id);
  await openChat(page);
  await openButton(chat(page)).click();
  await waitForGame(page, next);

  await page.locator(".game-selector .q-field__native").click();
  const rows = selectorRows(page);
  await expect(rows.first()).toContainText("Next1 vs Next2");
  await expect(rows.nth(1)).toContainText("Last1 vs Last2");
  await expect(rows.first().locator(".game-thumbnail")).toBeVisible();
});

/** Pick a game from the Game Selector's list by one of its players */
async function pick(page, player) {
  await page.locator(".game-selector .q-field__native").click();
  await selectorRows(page).filter({ hasText: player }).click();
}

test("going back by the game selector offers the next, not a rematch", async ({
  page,
}) => {
  const discordId = await signInConnected(page);
  const mine = { players: ["Mine1", "Mine2"] };
  const id = await seedGame(discordId, mine);
  await openGame(page, id);
  await selectOpened(page, await seedGame(discordId));
  const next = await seedGame(discordId);
  await moveOn(id, next, discordId, { ...ENDED, ...mine });

  // (my own game is listed by who I play)
  await pick(page, "Mine2");
  await waitForGame(page, id);
  await expect(nextGameNotice(page)).toBeVisible({ timeout: TIMEOUT });
  await page.waitForTimeout(1500);
  await expect(nextGameNotice(page)).toHaveCount(1);
  await expect(rematchNotice(page)).toHaveCount(0);
});

test("opening the next game from the chat and the notice at once lists it once", async ({
  page,
}) => {
  await openApp(page);
  const next = await seedGame();
  const id = await seedGame("1", { nextGameId: next });
  await openGame(page, id);
  await openChat(page);
  await expect(nextGameNotice(page)).toBeVisible({ timeout: TIMEOUT });

  const buttons = await Promise.all(
    [chat(page), nextGameNotice(page)].map((scope) =>
      openButton(scope).elementHandle()
    )
  );
  await page.evaluate(
    (buttons) => buttons.forEach((button) => button.click()),
    buttons
  );
  await waitForGame(page, next);
  await page.waitForTimeout(2000);
  const listed = await page.evaluate(() =>
    window.app.$store.state.game.list
      .map(({ config }) => config?.id)
      .filter(Boolean)
  );
  expect(listed).toEqual([next, id]);
});

test("a game left as soon as it's opened still has its board after a reload", async ({
  page,
}) => {
  await openApp(page);
  const next = await seedGame("1", { players: ["Next1", "Next2"] });
  const id = await seedGame("1", {
    players: ["Last1", "Last2"],
    nextGameId: next,
  });
  await openGame(page, id);
  await page.evaluate(
    async ([id, next]) => {
      const { dispatch } = window.app.$store;
      await dispatch("online/OPEN_GAME", { id: next });
      await dispatch("online/OPEN_GAME", { id });
    },
    [id, next]
  );
  await waitForGame(page, id);
  await page.waitForTimeout(1000);
  await page.goto("/");
  await waitForGame(page, id);

  await page.locator(".game-selector .q-field__native").click();
  const row = selectorRows(page).filter({ hasText: "Next1" });
  await expect(row).toBeVisible();
  await expect(row.locator(".game-thumbnail")).toBeVisible();
});

test("who asked for the rematch is taken to it, with no notice", async ({
  page,
}) => {
  const discordId = await signInConnected(page);
  const id = await seedGame(discordId, ENDED);
  await openGame(page, id);
  await openChat(page);
  const next = takbotGameID();
  stopTakbot = answerRequests((request) =>
    request.gameId === id
      ? {
          status: "done",
          result: { gameId: next, channelId: THREAD.channelId },
          // The thread moves on before takBot has answered
          apply: () => moveOn(id, next, discordId, ENDED),
        }
      : null
  );
  await page.evaluate(() => {
    window.app.$store.dispatch("online/REMATCH");
  });

  // The new game isn't there yet, so the old one is still on screen
  await expect(movedOn(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(nextGameNotice(page)).toHaveCount(0);
  await seedTakbotGame(next, {
    config: { discordIds: [discordId, "2"] },
    discord: THREAD,
  });
  await waitForGame(page, next);
  await expect(nextGameNotice(page)).toHaveCount(0);
});

//#endregion

test("a draft doesn't follow to another game", async ({ page }) => {
  const { discordId } = await openOwnChat(page);
  const other = await seedGame(discordId);
  await input(page).fill("For the first game");

  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    other
  );
  await waitForGame(page, other);
  await expect(input(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(input(page)).toHaveValue("");
});

test("a reply doesn't take focus to another game", async ({ page }) => {
  const { id, discordId } = await openOwnChat(page);
  const other = await seedGame(discordId);
  await input(page).fill("Hello");
  await input(page).press("Enter");
  await expect
    .poll(async () => (await chatRequests(id)).length, { timeout: TIMEOUT })
    .toBe(1);
  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    other
  );
  await waitForGame(page, other);
  await input(page).press("Escape");

  let answered = false;
  stopTakbot = answerRequests((request) =>
    request.gameId === id
      ? { status: "done", apply: () => (answered = true) }
      : null
  );
  await expect.poll(() => answered, { timeout: TIMEOUT }).toBe(true);
  await page.waitForTimeout(2000);
  await expect(input(page)).not.toBeFocused();
});

test("a message that arrives behind another tab marks Chat unread", async ({
  page,
}) => {
  const id = await seedGame();
  await seedMessages(id);
  const other = await seedGame();
  await openApp(page);
  await openGame(page, id);
  await showPanel(page);
  await page.locator('#right-drawer [data-test="openings"]').click();
  await expectChat(page, ["Message 1", "Message 2", "Message 3"]);
  await expect(unreadDot(page)).toHaveCount(0);

  await seedChat(id, { id: `${id}-4`, text: "Message 4" });
  await expect(unreadDot(page)).toBeVisible({ timeout: TIMEOUT });
  await openChat(page);
  await expect(unreadDot(page)).toHaveCount(0);

  // Nor does one that arrives while it's open, once it's left
  await seedChat(id, { id: `${id}-5`, text: "Message 5" });
  await expect(message(page, "Message 5")).toBeVisible({ timeout: TIMEOUT });
  await page.locator('#right-drawer [data-test="openings"]').click();
  await expect(unreadDot(page)).toHaveCount(0);

  // Switching games clears it
  await seedChat(id, { id: `${id}-6`, text: "Message 6" });
  await expect(unreadDot(page)).toBeVisible({ timeout: TIMEOUT });
  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    other
  );
  await waitForGame(page, other);
  await expect(unreadDot(page)).toHaveCount(0);
});

test("the list stays at its end, unless the reader scrolled up", async ({
  page,
}) => {
  const id = await seedGame();
  const now = Date.now();
  const seed = (n) =>
    seedChat(id, {
      id: `${id}-${n}`,
      discordId: String(n),
      text: `Message ${n}`,
      createdAt: new Date(now - 100000 + n * 1000),
    });
  await Promise.all(Array.from({ length: 20 }, (_, i) => seed(10 + i)));
  await openApp(page);
  await openGame(page, id);
  await openChat(page);

  const list = chat(page).locator(".scroll");
  const fromEnd = () =>
    list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect(message(page, "Message 29")).toBeInViewport({
    timeout: TIMEOUT,
  });
  await seed(30);
  await expect(message(page, "Message 30")).toBeInViewport({
    timeout: TIMEOUT,
  });

  await list.evaluate((el) => (el.scrollTop = 0));
  await page.waitForTimeout(200);
  await seed(31);
  await expect(message(page, "Message 31")).toHaveCount(1, {
    timeout: TIMEOUT,
  });
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  expect(await fromEnd()).toBeGreaterThan(100);
});

test("sending goes to the end of the list, and others' messages don't", async ({
  page,
}) => {
  const { id, discordId } = await openOwnChat(page);
  const now = Date.now();
  const seed = (n, data) =>
    seedChat(id, {
      id: `${id}-${n}`,
      discordId: String(n),
      text: `Message ${n}`,
      createdAt: new Date(now - 100000 + n * 1000),
      ...data,
    });
  await Promise.all(Array.from({ length: 20 }, (_, i) => seed(10 + i)));
  await expect(message(page, "Message 29")).toBeInViewport({
    timeout: TIMEOUT,
  });
  const list = chat(page).locator(".scroll");
  const fromEnd = () =>
    list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  const scrollUp = async () => {
    await list.evaluate((el) => (el.scrollTop = 0));
    await page.waitForTimeout(200);
  };

  await scrollUp();
  await page.evaluate(() => (window.takbotTimeout = 60000));
  await input(page).fill("Hello there");
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  await input(page).press("Enter");
  // At once: takBot hasn't answered
  await expect.poll(fromEnd, { timeout: 5000 }).toBeLessThanOrEqual(8);
  await seed(30, { discordId, text: "Hello there" });
  await expect(message(page, "Hello there")).toBeInViewport({
    timeout: TIMEOUT,
  });

  // Reading back while it's still being sent, another's message doesn't move
  await scrollUp();
  await seed(31);
  await expect(message(page, "Message 31")).toHaveCount(1, {
    timeout: TIMEOUT,
  });
  await page.waitForTimeout(500);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
});

//#endregion
