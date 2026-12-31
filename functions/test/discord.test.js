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

const fails = (answers, reason, status, fake = fakeFetch(...answers)) =>
  assert.rejects(ask(fake.fetch), (error) => {
    assert.ok(error instanceof DiscordError);
    assert.equal(error.reason, reason);
    assert.equal(error.status, status);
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
        "rejected",
        status
      )
    )
  );
});

test("any other failure means Discord is unavailable", async () => {
  const offline = new Error(`connect failed: ${SECRET} ${CODE}`);
  const garbled = new SyntaxError(`Unexpected token: ${SECRET}`);
  const cases = [
    [500, respond(500, {})],
    [429, respond(429, {})],
    [undefined, offline],
    [200, respond(200, garbled)],
    [200, respond(200, null)],
    [undefined, TOKEN, offline],
    [500, TOKEN, respond(500, {})],
    [401, TOKEN, respond(401, {})],
    [200, TOKEN, respond(200, garbled)],
    [200, TOKEN, respond(200, { username: "ann" })],
    [200, TOKEN, respond(200, null)],
  ];
  await Promise.all(
    cases.map(([status, ...answers]) => fails(answers, "unavailable", status))
  );
});

test("asks no further when the token answer has no token", async () => {
  const fake = fakeFetch(respond(200, {}), respond(200, USER));
  await fails([], "unavailable", 200, fake);
  assert.equal(fake.calls.length, 1);
});

test("gives each call ten seconds", async (t) => {
  const timeout = t.mock.method(AbortSignal, "timeout");
  const { fetch, calls } = fakeFetch(TOKEN, respond(200, USER));
  await ask(fetch);

  assert.deepEqual(
    timeout.mock.calls.map((call) => call.arguments),
    [[10000], [10000]]
  );
  assert.deepEqual(
    calls.map((call) => call.options.signal),
    timeout.mock.calls.map((call) => call.result)
  );
});

test("a call that is given up on means Discord is unavailable", async () => {
  const aborted = new DOMException("This operation was aborted", "AbortError");
  await fails([aborted], "unavailable", undefined);
  await fails([TOKEN, aborted], "unavailable", undefined);
});

const LOCAL = [
  "http://localhost:8081/auth/discord",
  "http://localhost:8082/auth/discord",
];

// Run `fn` with FUNCTIONS_EMULATOR set to `value`, or unset
const withEmulator = (value, fn) => {
  const previous = process.env.FUNCTIONS_EMULATOR;
  const set = (to) => {
    if (to === undefined) {
      delete process.env.FUNCTIONS_EMULATOR;
    } else {
      process.env.FUNCTIONS_EMULATOR = to;
    }
  };
  set(value);
  try {
    fn();
  } finally {
    set(previous);
  }
};

test("only the listed redirects are allowed", () => {
  assert.deepEqual(REDIRECTS, [
    "https://ptn.ninja/auth/discord",
    "https://next.ptn.ninja/auth/discord",
    "https://dev.ptn.ninja/auth/discord",
  ]);
  for (const value of [undefined, "true"]) {
    withEmulator(value, () => {
      for (const uri of REDIRECTS) {
        assert.equal(isAllowedRedirect(uri), true, uri);
      }
      for (const uri of [
        "https://ptn.ninja/auth/discord/",
        "https://ptn.ninja.evil.com/auth/discord",
        "http://ptn.ninja/auth/discord",
        "http://localhost:8083/auth/discord",
        "",
        undefined,
      ]) {
        assert.equal(isAllowedRedirect(uri), false, String(uri));
      }
    });
  }
});

test("the dev servers' redirects are allowed only in the emulator", () => {
  for (const [value, allowed] of [
    [undefined, false],
    ["false", false],
    ["true", true],
  ]) {
    withEmulator(value, () => {
      for (const uri of LOCAL) {
        assert.equal(isAllowedRedirect(uri), allowed, `${uri} ${value}`);
      }
    });
  }
});
