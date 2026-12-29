const test = require("node:test");
const assert = require("node:assert/strict");
const {
  REDIRECTS,
  DiscordError,
  isAllowedRedirect,
  identify,
} = require("../lib/discord");

const CODE = "the-code-4f9a";
const SECRET = "the-secret-7c2e";

const respond = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    if (body instanceof Error) {
      throw body;
    }
    return body;
  },
});

const TOKEN = respond(200, { access_token: "tok-1" });
const USER = {
  id: "42",
  username: "ann",
  global_name: "Ann B",
  avatar: "abc",
};

// Answers the calls in order; an Error is thrown, as fetch does when offline
const fakeFetch = (...answers) => {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url, options });
    const answer = answers[calls.length - 1];
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  };
  return { fetch, calls };
};

const ask = (fetch) =>
  identify({
    code: CODE,
    redirectUri: REDIRECTS[0],
    clientId: "client-1",
    clientSecret: SECRET,
    fetch,
  });

const fails = (answers, reason) =>
  assert.rejects(ask(fakeFetch(...answers).fetch), (error) => {
    assert.ok(error instanceof DiscordError);
    assert.equal(error.reason, reason);
    const shown = `${error.message}\n${error.stack}\n${JSON.stringify(error)}`;
    assert.ok(!shown.includes(SECRET));
    assert.ok(!shown.includes(CODE));
    assert.equal(error.cause, undefined);
    return true;
  });

test("trades the code for a token, then asks who it belongs to", async () => {
  const { fetch, calls } = fakeFetch(TOKEN, respond(200, USER));
  await ask(fetch);

  assert.equal(calls.length, 2);
  const [token, user] = calls;
  assert.equal(token.url, "https://discord.com/api/oauth2/token");
  assert.equal(token.options.method, "POST");
  assert.equal(
    token.options.headers["Content-Type"],
    "application/x-www-form-urlencoded"
  );
  assert.deepEqual(
    Object.fromEntries(new URLSearchParams(token.options.body)),
    {
      client_id: "client-1",
      client_secret: SECRET,
      grant_type: "authorization_code",
      code: CODE,
      redirect_uri: REDIRECTS[0],
    }
  );
  assert.equal(user.url, "https://discord.com/api/users/@me");
  assert.equal(user.options.headers.Authorization, "Bearer tok-1");
});

test("answers with the Discord user", async () => {
  const { fetch } = fakeFetch(TOKEN, respond(200, USER));
  assert.deepEqual(await ask(fetch), {
    id: "42",
    username: "ann",
    displayName: "Ann B",
    avatar: "abc",
  });
});

test("falls back to the username, and to no avatar", async () => {
  const { fetch } = fakeFetch(
    TOKEN,
    respond(200, {
      id: "42",
      username: "ann",
      global_name: null,
      avatar: null,
    })
  );
  assert.deepEqual(await ask(fetch), {
    id: "42",
    username: "ann",
    displayName: "ann",
    avatar: null,
  });
});

test("a code Discord refuses is rejected", async () => {
  await Promise.all(
    [400, 401].map((status) =>
      fails(
        [respond(status, { error: "invalid_grant", error_description: CODE })],
        "rejected"
      )
    )
  );
});

test("any other failure means Discord is unavailable", async () => {
  const offline = new Error(`connect failed: ${SECRET} ${CODE}`);
  const garbled = new SyntaxError(`Unexpected token: ${SECRET}`);
  const cases = [
    [respond(500, {})],
    [respond(429, {})],
    [offline],
    [respond(200, garbled)],
    [respond(200, {})],
    [respond(200, null)],
    [TOKEN, offline],
    [TOKEN, respond(500, {})],
    [TOKEN, respond(401, {})],
    [TOKEN, respond(200, garbled)],
    [TOKEN, respond(200, { username: "ann" })],
    [TOKEN, respond(200, null)],
  ];
  await Promise.all(cases.map((answers) => fails(answers, "unavailable")));
});

test("only the listed redirects are allowed", () => {
  assert.deepEqual(REDIRECTS, [
    "https://ptn.ninja/auth/discord",
    "https://ptn-ninja.web.app/auth/discord",
    "https://ptn-ninja-staging.web.app/auth/discord",
    "https://ptn-ninja-dev.web.app/auth/discord",
    "http://localhost:8081/auth/discord",
    "http://localhost:8082/auth/discord",
  ]);
  for (const uri of REDIRECTS) {
    assert.equal(isAllowedRedirect(uri), true, uri);
  }
  for (const uri of [
    "https://ptn.ninja/auth/discord/",
    "https://ptn.ninja.evil.com/auth/discord",
    "http://ptn.ninja/auth/discord",
    "",
    undefined,
  ]) {
    assert.equal(isAllowedRedirect(uri), false, String(uri));
  }
});
