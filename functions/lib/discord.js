// Asks Discord who is signing in (OAuth2 code grant). `fetch` is passed in.
// Nothing here may put the client secret or the code in a log or an error, so
// failures are reported by reason and HTTP status alone, without Discord's or
// fetch's message.

const TOKEN_URL = "https://discord.com/api/oauth2/token";
const USER_URL = "https://discord.com/api/users/@me";

// How long each call to Discord may take
const TIMEOUT_MS = 10000;

const REDIRECTS = [
  "https://ptn.ninja/auth/discord",
  "https://next.ptn.ninja/auth/discord",
  "https://dev.ptn.ninja/auth/discord",
];

// The dev servers, whose app calls the Functions emulator
const LOCAL_REDIRECTS = [
  "http://localhost:8081/auth/discord",
  "http://localhost:8082/auth/discord",
];

class DiscordError extends Error {
  // `status` is Discord's HTTP status, undefined if no answer came
  constructor(reason, status) {
    super(`Discord sign-in: ${reason}`);
    this.name = "DiscordError";
    this.reason = reason;
    this.status = status;
  }
}

const isAllowedRedirect = (uri) =>
  REDIRECTS.includes(uri) ||
  (process.env.FUNCTIONS_EMULATOR === "true" && LOCAL_REDIRECTS.includes(uri));

// The status and JSON answer of a request, or a DiscordError
const request = async (fetch, url, options, rejectedStatuses = []) => {
  let status;
  let body;
  try {
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    if (response.ok) {
      body = await response.json();
    }
  } catch (error) {
    // Dropped: its message could repeat what was sent
  }
  if (rejectedStatuses.includes(status)) {
    throw new DiscordError("rejected", status);
  }
  if (!body) {
    throw new DiscordError("unavailable", status);
  }
  return { status, body };
};

const identify = async ({
  code,
  redirectUri,
  clientId,
  clientSecret,
  fetch,
}) => {
  const { status: tokenStatus, body: token } = await request(
    fetch,
    TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      }).toString(),
    },
    [400, 401]
  );
  if (!token.access_token) {
    throw new DiscordError("unavailable", tokenStatus);
  }

  const { status: userStatus, body: user } = await request(fetch, USER_URL, {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  if (!user.id) {
    throw new DiscordError("unavailable", userStatus);
  }
  return {
    id: user.id,
    username: user.username,
    displayName: user.global_name || user.username,
    avatar: user.avatar || null,
  };
};

module.exports = {
  REDIRECTS,
  DiscordError,
  isAllowedRedirect,
  identify,
};
