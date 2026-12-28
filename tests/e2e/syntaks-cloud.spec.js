// @ts-check
// syntaks (cloud) (src/bots/syntaks-cloud.js), against a stand-in for its
// server: what it is asked, how its answers are read, and its failures.
const { test, expect } = require("@playwright/test");

const SERVER = "https://tak-analysis.jonathanhallstrom.workers.dev/**";
const PTN = `[Size "6"]
[Komi "2"]
[Opening "swap"]

1. a6 f1
2. d3 c3
3. d4 c4
4. d5 c5
5. d2 c2
6. b2 b3
7. e2 e3
`;

// 80 plies, so 81 positions: more than are sent at once
const BATCH = 64;
const LONG_PTN = `[Size "6"]
[Komi "2"]
[Opening "swap"]

1. a6 f1
${Array.from(
  { length: 39 },
  (_, i) => `${i + 2}. ${i % 2 ? "f2- a5+" : "f1+ a6-"}`
).join("\n")}
`;

const answer = (over = {}) => ({
  score: { type: "cp", value: 120 },
  wdl: { win: 600, draw: 300, loss: 100 },
  pv: ["e5", "e4"],
  nodes: 1070542,
  engine: { name: "syntaks", commit: "test" },
  ...over,
});

// Answers each request with `reply(body, index)`: { status, json }, or
// "drop" to fail it
async function serve(page, reply) {
  const seen = { bodies: [], open: 0, most: 0 };
  await page.route(SERVER, async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
    };
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers });
    }
    const body = route.request().postDataJSON();
    const index = seen.bodies.push(body) - 1;
    seen.open++;
    seen.most = Math.max(seen.most, seen.open);
    const result = await reply(body, index);
    seen.open--;
    if (result === "drop") return route.abort().catch(() => {});
    return route
      .fulfill({
        status: result.status || 200,
        headers,
        contentType: "application/json",
        body: result.json ? JSON.stringify(result.json) : "",
      })
      .catch(() => {});
  });
  return seen;
}

async function open(page, ptn = PTN) {
  await page.goto("/");
  await page.waitForFunction(
    () => window.app && window.app.$store && window.app.$game
  );
  await page.evaluate(async (ptn) => {
    const store = window.app.$store;
    await store.dispatch("game/ADD_GAME", { ptn, name: "Cloud Test" });
    if (!store.state.analysis.activeBots.includes("syntaks-cloud")) {
      await store.dispatch("analysis/ADD_ACTIVE_BOT", "syntaks-cloud");
    }
    store.commit("analysis/SET", ["botID", "syntaks-cloud"]);
    window.__errors = [];
    const bot = store.getters["analysis/bot"];
    const report = bot.onError;
    bot.onError = (...args) => {
      report(...args);
      window.__errors.push(bot.state.error);
    };
  }, ptn);
}

const run = (page, method) =>
  page.evaluate(async (method) => {
    const store = window.app.$store;
    const bot = store.getters["analysis/bot"];
    await bot[method]().catch(() => {});
    return {
      errors: window.__errors,
      running: bot.state.isRunning,
      positions: Object.fromEntries(
        Object.entries(bot.positions).map(([tps, [s]]) => [
          tps,
          {
            ply: s.ply.text,
            following: s.followingPlies.length,
            evaluation: s.evaluation,
            scoreText: s.scoreText,
            wdl: s.wdl,
            nodes: s.nodes,
          },
        ])
      ),
    };
  }, method);

test("a game's positions are sent several at a time, each once", async ({
  page,
}) => {
  const seen = await serve(page, async () => {
    await new Promise((then) => setTimeout(then, 50));
    return { json: answer() };
  });
  await open(page);
  const { errors, running, positions } = await run(page, "analyzeGame");
  expect(errors).toEqual([]);
  expect(running).toBe(false);
  // 14 plies: the position before each, and the last
  expect(seen.bodies.length).toBe(15);
  expect(new Set(seen.bodies.map(({ tps }) => tps)).size).toBe(15);
  expect(seen.bodies.every(({ komi }) => komi === 2)).toBe(true);
  expect(seen.most).toBeGreaterThan(1);
  expect(Object.keys(positions).length).toBe(15);

  // Scores come from the player to move's view, and are kept from player 1's
  Object.entries(positions).forEach(([tps, result]) => {
    const white = tps.split(" ")[1] === "1";
    expect(result.evaluation).toBeCloseTo(white ? 50 : -50, 6);
    expect(result.wdl).toEqual({
      player1: white ? 600 : 100,
      draw: 300,
      player2: white ? 100 : 600,
    });
    expect(result.nodes).toBe(1070542);
    expect(result.ply).toBe("e5");
    expect(result.following).toBe(1);
  });
});

test("a long game's positions are sent 64 at a time", async ({ page }) => {
  let fill = () => {};
  const full = new Promise((then) => (fill = () => then(undefined)));
  const seen = await serve(page, async (body, index) => {
    // The first batch is held until all of it has been sent
    if (index === BATCH - 1) fill();
    await full;
    return { json: answer() };
  });
  await open(page, LONG_PTN);
  const { errors, positions } = await run(page, "analyzeGame");
  expect(errors).toEqual([]);
  expect(seen.most).toBe(BATCH);
  expect(seen.bodies.length).toBe(81);
  expect(Object.keys(positions).length).toBe(81);
});

test("a forced win is scored for the player who has it", async ({ page }) => {
  await serve(page, () => ({
    json: answer({
      score: { type: "mate", value: -2 },
      wdl: { win: 0, draw: 0, loss: 1000 },
      pv: ["a1", "d6", "a2", "d1"],
    }),
  }));
  // Black to move, losing
  await open(page, PTN.replace("7. e2 e3", "7. e2"));
  await page.evaluate(() =>
    window.app.$store.dispatch("game/LAST", {}).catch(() => {})
  );
  const { positions } = await run(page, "analyzeCurrentPosition");
  const [[tps, result]] = Object.entries(positions);
  expect(tps.split(" ")[1]).toBe("2");
  expect(result.evaluation).toBe(100);
  expect(result.scoreText).toMatch(/^[RF]2$/);
});

test("a busy server is asked again", async ({ page }) => {
  const seen = await serve(page, (body, index) =>
    index === 0 ? { status: 503 } : { json: answer() }
  );
  await open(page);
  const { errors, positions } = await run(page, "analyzeCurrentPosition");
  expect(errors).toEqual([]);
  expect(seen.bodies.length).toBe(2);
  expect(Object.keys(positions).length).toBe(1);
});

test("a refused position stops the analysis with one error", async ({
  page,
}) => {
  const seen = await serve(page, () => ({ status: 400 }));
  await open(page, LONG_PTN);
  const { errors, running } = await run(page, "analyzeGame");
  expect(errors).toEqual(["syntaks (cloud) can't analyze this position."]);
  expect(running).toBe(false);
  // (not asked again, and no second batch)
  expect(seen.bodies.length).toBeLessThanOrEqual(BATCH);
});

test("a refusal that says why is shown with its reason", async ({ page }) => {
  await serve(page, () => ({
    status: 400,
    json: { error: "unsupported komi" },
  }));
  await open(page);
  const { errors } = await run(page, "analyzeGame");
  expect(errors).toEqual(["unsupported komi"]);
});

test("stopping the analysis stops its requests, with no error", async ({
  page,
}) => {
  let answerAll = () => {};
  const held = new Promise((then) => (answerAll = () => then(undefined)));
  const seen = await serve(page, async () => {
    await held;
    return { json: answer() };
  });
  await open(page, LONG_PTN);
  const done = run(page, "analyzeGame");
  await expect.poll(() => seen.bodies.length).toBe(BATCH);
  await page.evaluate(() =>
    window.app.$store.getters["analysis/bot"].terminate()
  );
  const { errors, running, positions } = await done;
  answerAll();
  expect(errors).toEqual([]);
  expect(running).toBe(false);
  expect(positions).toEqual({});
  expect(seen.bodies.length).toBe(BATCH);
});

test("other board sizes are refused without asking the server", async ({
  page,
}) => {
  const seen = await serve(page, () => ({ json: answer() }));
  await open(page, '[Size "5"]\n\n1. a5 e1\n');
  const { errors } = await run(page, "analyzeCurrentPosition");
  expect(errors.length).toBe(1);
  expect(seen.bodies).toEqual([]);
});

test("it's on by default, with no settings button", async ({
  browser,
  baseURL,
}) => {
  // A first visit, with nothing stored
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    const seen = await serve(page, () => ({ json: answer() }));
    await page.goto("/");
    await page.waitForFunction(
      () => window.app && window.app.$store && window.app.$game
    );
    const engines = await page.evaluate(async (ptn) => {
      const store = window.app.$store;
      // (the starting game, still loading, would bring back its own tab)
      await store.dispatch("game/ADD_GAME", { ptn, name: "First Visit" });
      await store.dispatch("ui/SET_UI", ["showText", true]);
      await store.dispatch("ui/SET_UI", ["textTab", "engines"]);
      return store.state.analysis.activeBots;
    }, PTN);
    expect(engines).toEqual(["tiltak", "syntaks-cloud", "tinue-solver"]);

    // The others have limits to set; the server sets this one's
    const panels = page.locator(".bot-suggestions");
    await expect(panels).toHaveCount(3);
    const button = ".bot-settings-btn";
    await expect(panels.nth(0).locator(button)).toBeVisible();
    await expect(panels.nth(1)).toContainText("syntaks (cloud)");
    await expect(panels.nth(1).locator(button)).toHaveCount(0);
    await expect(panels.nth(2).locator(button)).toBeVisible();

    // Nothing is sent until an analysis is started
    expect(seen.bodies).toEqual([]);
  } finally {
    await context.close();
  }
});
