// Asks Discord who is signing in (OAuth2 code grant). `fetch` is passed in.
// Nothing here may put the client secret or the code in a log or an error, so
// failures are reported by reason alone, without Discord's or fetch's message.

const TOKEN_URL = "https://discord.com/api/oauth2/token";
const USER_URL = "https://discord.com/api/users/@me";

const REDIRECTS = [
  "https://ptn.ninja/auth/discord",
  "https://ptn-ninja.web.app/auth/discord",
  "https://ptn-ninja-staging.web.app/auth/discord",
  "https://ptn-ninja-dev.web.app/auth/discord",
  "http://localhost:8081/auth/discord",
  "http://localhost:8082/auth/discord",
];

class DiscordError extends Error {
  constructor(reason) {
    super(`Discord sign-in: ${reason}`);
    this.name = "DiscordError";
    this.reason = reason;
  }
}

const isAllowedRedirect = (uri) => REDIRECTS.includes(uri);

// The JSON answer to a request, or a DiscordError
const request = async (fetch, url, options, rejectedStatuses = []) => {
  let body;
  try {
    const response = await fetch(url, options);
    if (rejectedStatuses.includes(response.status)) {
      throw new DiscordError("rejected");
    }
    if (response.ok) {
      body = await response.json();
    }
  } catch (error) {
    if (error instanceof DiscordError) {
      throw error;
    }
  }
  if (!body) {
    throw new DiscordError("unavailable");
  }
  return body;
};

const identify = async ({
  code,
  redirectUri,
  clientId,
  clientSecret,
  fetch,
}) => {
  const token = await request(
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
    throw new DiscordError("unavailable");
  }

  const user = await request(fetch, USER_URL, {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  if (!user.id) {
    throw new DiscordError("unavailable");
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
