// Unit tests for which PlayTak servers a site uses. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import { playtakHosts } from "../../src/utils/playtakHosts.js";

const LIVE = { ws: "playtak.com", api: "api.playtak.com", sameGames: true };
const STAGING = {
  ws: "playtak.com",
  api: "api.beta.playtak.com",
  sameGames: false,
};

test("the live site uses the live servers", () => {
  for (const hostname of ["ptn.ninja", "ptn-ninja.web.app", ""]) {
    assert.deepEqual(playtakHosts({ hostname, beta: false }), LIVE);
  }
});

test("the staging sites take past games from the beta API", () => {
  for (const hostname of [
    "ptn-ninja-staging.web.app",
    "ptn-ninja-staging.firebaseapp.com",
    "ptn-ninja-staging--board-views-abc123.web.app",
    "ptn-ninja-dev.web.app",
  ]) {
    assert.deepEqual(playtakHosts({ hostname, beta: false }), STAGING);
  }
});

test("a debug build uses beta for both", () => {
  assert.deepEqual(playtakHosts({ hostname: "localhost", beta: true }), {
    ws: "beta.playtak.com",
    api: "api.beta.playtak.com",
    sameGames: true,
  });
});
