// @ts-check
// The first entry to 3D (BoardScene.vue, scene3d/tiers.js): what is
// compiled before its first frame, in a fresh browser with the shader
// caches defeated
const { test, expect } = require("@playwright/test");
const { openApp } = require("./helpers");
const {
  useWebGLArgs,
  choose,
  find,
  showing,
  hasWebGL,
  CHEAP_SCENE,
} = require("./scene-helpers");

useWebGLArgs(test);

// Each test opens a browser of its own, and compiles every program from
// nothing (some 20 s under software rendering, more on a loaded machine)
test.describe.configure({ timeout: 300000 });

// The drivers' and the browser's shader caches, off: Chromium's own
// (program and disk caches), NVIDIA's disk cache and Mesa's. A fresh browser
// has nothing in memory.
const CACHE_OFF_ARGS = [
  "--disable-gpu-shader-disk-cache",
  "--disable-gpu-program-cache",
];
const CACHE_OFF_ENV = {
  __GL_SHADER_DISK_CACHE: "0",
  MESA_SHADER_CACHE_DISABLE: "true",
};

// A browser of its own, as the specs' (WEBGL_ARGS where given), with the
// caches off
const freshBrowser = (browserType) =>
  browserType.launch({
    args: [
      "--disable-web-security",
      ...(process.env.WEBGL_ARGS || "").split(" ").filter(Boolean),
      ...CACHE_OFF_ARGS,
    ],
    env: { ...process.env, ...CACHE_OFF_ENV },
  });

// In the page, before the app: every program linked, with its shaders'
// sources and when, and when the scene first shows (`.board-scene` on the
// board space)
const recordPrograms = () => {
  const log = (window.__programs = {
    links: [],
    shown: null,
    chosen: null,
  });
  const sources = new WeakMap();
  const attached = new WeakMap();
  const P = WebGL2RenderingContext.prototype;
  const shaderSource = P.shaderSource;
  P.shaderSource = function (shader, source) {
    sources.set(shader, { source, type: null });
    return shaderSource.call(this, shader, source);
  };
  const createShader = P.createShader;
  P.createShader = function (type) {
    const shader = createShader.call(this, type);
    if (shader) sources.set(shader, { source: "", type });
    return shader;
  };
  const attachShader = P.attachShader;
  P.attachShader = function (program, shader) {
    const list = attached.get(program) || [];
    list.push(shader);
    attached.set(program, list);
    return attachShader.call(this, program, shader);
  };
  const linkProgram = P.linkProgram;
  P.linkProgram = function (program) {
    const shaders = (attached.get(program) || []).map((shader) => {
      const made = sources.get(shader) || { source: "", type: null };
      return {
        source: made.source,
        vertex: made.type === this.VERTEX_SHADER,
      };
    });
    log.links.push({ at: performance.now(), shaders });
    return linkProgram.call(this, program);
  };
  new MutationObserver(() => {
    if (
      log.shown === null &&
      document.querySelector(".board-space.board-scene")
    ) {
      log.shown = performance.now();
    }
  }).observe(document, {
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
    childList: true,
  });
};

// Every shader of the programs linked before the scene showed, as ANGLE
// translates it for the driver (WEBGL_debug_shaders), compiled again in a
// context of its own once the scene has shown: { programs, translated:
// [[vertex, fragment], …] } (null where the browser can't say)
const translatedBeforeShown = (page) =>
  page.evaluate(() => {
    const log = window.__programs;
    const before = log.links.filter((link) => link.at <= log.shown);
    const gl = document.createElement("canvas").getContext("webgl2");
    const debug = gl && gl.getExtension("WEBGL_debug_shaders");
    const translate = ({ source, vertex }) => {
      if (!debug) return null;
      const shader = gl.createShader(
        vertex ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER
      );
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      const text = debug.getTranslatedShaderSource(shader);
      gl.deleteShader(shader);
      return text;
    };
    return {
      programs: before.length,
      translated: before.map((link) => link.shaders.map(translate)),
      ms: log.shown - log.chosen,
    };
  });

// The cost a driver sees in a shader (ANGLE's translation of it): how many
// texture reads its main() makes once every loop whose bound is a constant
// is unrolled and every function it calls is inlined, as drivers do. A loop
// to a bound known only as it runs counts once. This is what 21fa8a43's
// shadow taps (a constant bound of 32 with a break) made five times dearer.
const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
// The index of the bracket that closes the one at `open`
const closing = (text, open) => {
  const pair = { "(": ")", "{": "}" }[text[open]];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === text[open]) depth++;
    else if (text[i] === pair && --depth === 0) return i;
  }
  return text.length - 1;
};
const KEYWORDS = new Set(["if", "for", "while", "switch", "return", "else"]);
const unrolledReads = (source) => {
  const text = stripComments(source);
  // Functions defined at the top level: name → body (overloads summed as
  // the dearest of them)
  const bodies = {};
  const head = /\b(\w+)\s*\(([^()]*)\)\s*\{/g;
  let depth = 0;
  let from = 0;
  let match;
  while ((match = head.exec(text))) {
    for (let i = from; i < match.index; i++) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}") depth--;
    }
    const open = match.index + match[0].length - 1;
    if (depth === 0 && !KEYWORDS.has(match[1])) {
      const end = closing(text, open);
      (bodies[match[1]] = bodies[match[1]] || []).push(
        text.slice(open + 1, end)
      );
      head.lastIndex = end + 1;
      from = end + 1;
    } else {
      from = match.index;
    }
  }
  const memo = {};
  const costOf = (name, stack) => {
    if (name in memo) return memo[name];
    if (stack.includes(name)) return 0;
    const cost = Math.max(
      ...bodies[name].map((body) => cost_(body, [...stack, name]))
    );
    memo[name] = cost;
    return cost;
  };
  // A constant bound: for (int i = A; i < B; …) or <=, with A and B
  // integer literals, ANGLE's parentheses and names allowed
  const boundOf = (header) => {
    const m = header.match(
      /^\s*(?:highp\s+|mediump\s+|lowp\s+)?int\s+(\w+)\s*=\s*\(?\s*(-?\d+)\s*\)?\s*;\s*\(?\s*\1\s*(<=?)\s*\(?\s*(-?\d+)\s*\)?\s*\)?\s*;/
    );
    if (!m) return 1;
    const n = Number(m[4]) - Number(m[2]) + (m[3] === "<=" ? 1 : 0);
    return Math.max(n, 1);
  };
  const cost_ = (body, stack) => {
    let cost = 0;
    let i = 0;
    const loop = /\bfor\s*\(/g;
    while (i < body.length) {
      loop.lastIndex = i;
      const found = loop.exec(body);
      const end = found ? found.index : body.length;
      cost += flat(body.slice(i, end), stack);
      if (!found) break;
      const open = found.index + found[0].length - 1;
      const close = closing(body, open);
      const times = boundOf(body.slice(open + 1, close));
      let start = close + 1;
      while (/\s/.test(body[start] || "")) start++;
      let stop;
      if (body[start] === "{") {
        stop = closing(body, start);
      } else {
        stop = body.indexOf(";", start);
        if (stop < 0) stop = body.length - 1;
      }
      cost += times * cost_(body.slice(start, stop + 1), stack);
      i = stop + 1;
    }
    return cost;
  };
  const flat = (text, stack) => {
    let cost = (text.match(/\btexture\w*\s*\(/g) || []).length;
    const call = /\b(\w+)\s*\(/g;
    let m;
    while ((m = call.exec(text))) {
      if (bodies[m[1]] && m[1] !== "main") cost += costOf(m[1], stack);
    }
    return cost;
  };
  return bodies.main ? costOf("main", []) : 0;
};

// What entering 3D compiles before its first frame, at `tier`, in a fresh
// browser with the caches off: { programs, length (of the shaders as
// translated, summed), reads (unrolledReads, summed), ms (from choosing 3D
// to the scene shown) }
const firstEntry = async (browserType, baseURL, tier) => {
  const browser = await freshBrowser(browserType);
  try {
    const page = await browser.newPage({ baseURL });
    await page.addInitScript(recordPrograms);
    await page.addInitScript((tier) => {
      window.__sceneTest = { quality: tier };
    }, tier);
    await page.goto("/", { timeout: 120000 });
    await page.waitForFunction(
      () => window.app && window.app.$store && window.app.$game,
      null,
      { timeout: 120000 }
    );
    const webgl = await page.evaluate(() =>
      Boolean(document.createElement("canvas").getContext("webgl2"))
    );
    if (!webgl) return null;
    await page.evaluate(() => (window.__programs.chosen = performance.now()));
    await choose(page, "3d");
    await expect(page.locator(".board-space.board-scene")).toHaveCount(1, {
      timeout: 240000,
    });
    const { programs, translated, ms } = await translatedBeforeShown(page);
    expect(
      translated.every((shaders) => shaders.every((text) => text !== null)),
      "WEBGL_debug_shaders translates every shader"
    ).toBe(true);
    const shaders = translated.flat();
    return {
      programs,
      // (ANGLE's GL back end translates to GLSL; its Vulkan one, under
      // software rendering, to something else, which these don't read)
      glsl: shaders.every((text) => /\bvoid\s+main\s*\(/.test(text)),
      length: shaders.reduce((sum, text) => sum + text.length, 0),
      reads: shaders.reduce((sum, text) => sum + unrolledReads(text), 0),
      ms,
    };
  } finally {
    await browser.close();
  }
};

// The bars: what the first entry compiled at 251ab052, at each tier (ANGLE
// on the GPU: low 31 programs, 538990 characters, 114 reads; medium 36,
// 867141, 185; high 38, 993797, 343), with room for a little growth: two
// programs more, a tenth more source and texture reads. 21fa8a43's shadow
// taps, a constant bound of 32 with a break, read 1819, 2510 and 2978
// (and took 9.1, 20.3 and 21.0 s against 6.2, 13.2 and 14.3), and fail them.
// `split` (C): the first frame waiting only for what it draws, the rest
// made behind it: 16 programs at Medium, and two more of room.
const BARS = {
  low: { programs: 33, length: 593000, reads: 126 },
  medium: { programs: 38, length: 954000, reads: 204, split: 18 },
  high: { programs: 40, length: 1094000, reads: 378 },
};

for (const tier of ["low", "medium", "high"]) {
  test(`the first entry compiles no more than its bar: ${tier}`, async ({
    playwright,
    baseURL,
  }) => {
    const entry = await firstEntry(playwright.chromium, baseURL, tier);
    test.skip(!entry, "no WebGL");
    console.log(
      `first entry, ${tier}: ${entry.programs} programs, ${
        entry.length
      } characters translated, ${
        entry.reads
      } texture reads unrolled, ${Math.round(entry.ms)} ms to the scene shown`
    );
    const bar = BARS[tier];
    expect(entry.programs, "programs").toBeLessThanOrEqual(bar.programs);
    if (!entry.glsl) {
      console.log("(not translated to GLSL: the programs alone are measured)");
      return;
    }
    expect(entry.length, "translated length").toBeLessThanOrEqual(bar.length);
    expect(entry.reads, "texture reads unrolled").toBeLessThanOrEqual(
      bar.reads
    );
  });
}

// While 3D gets ready (B): the 2D board stays, with the app's progress over
// it once the wait passes 300 ms, until the first 3D frame. The browser's
// compiles held (COMPLETION_STATUS_KHR answered "not yet") while
// window.__holdCompile, KHR_parallel_shader_compile hidden where `blocking`;
// on the page's clock: when 3D was chosen (__chosenAt), when the indication
// was put in (__indicatedAt), every WebGL context made (__contexts), the
// first shader compiled (__compiledAt), every frame (__frames), long tasks
// (__long: [start, duration]) and errors
const heldPage = async (
  context,
  { blocking = false, scene = {}, baseURL } = {}
) => {
  const page = await context.newPage(baseURL ? { baseURL } : undefined);
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.addInitScript((blocking) => {
    window.__holdCompile = false;
    window.__chosenAt = null;
    window.__indicatedAt = [];
    window.__contexts = [];
    window.__compiledAt = null;
    window.__frames = [];
    window.__long = [];
    const proto = WebGL2RenderingContext.prototype;
    const getExtension = proto.getExtension;
    proto.getExtension = function (name) {
      return blocking && name === "KHR_parallel_shader_compile"
        ? null
        : getExtension.call(this, name);
    };
    const getProgramParameter = proto.getProgramParameter;
    proto.getProgramParameter = function (program, name) {
      return name === 0x91b1 && window.__holdCompile
        ? false
        : getProgramParameter.call(this, program, name);
    };
    const compileShader = proto.compileShader;
    proto.compileShader = function (shader) {
      if (window.__compiledAt === null) window.__compiledAt = performance.now();
      return compileShader.call(this, shader);
    };
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (/webgl/.test(type)) window.__contexts.push(performance.now());
      return getContext.call(this, type, ...rest);
    };
    const frame = () => {
      window.__frames.push(performance.now());
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    new PerformanceObserver((list) =>
      list
        .getEntries()
        .forEach((entry) =>
          window.__long.push([entry.startTime, entry.duration])
        )
    ).observe({ entryTypes: ["longtask"] });
    document.addEventListener("DOMContentLoaded", () =>
      new MutationObserver((records) =>
        records.forEach((record) =>
          record.addedNodes.forEach((node) => {
            if (
              node.nodeType === 1 &&
              (node.matches(".board-scene-loading") ||
                node.querySelector(".board-scene-loading"))
            ) {
              window.__indicatedAt.push(performance.now());
            }
          })
        )
      ).observe(document.body, { childList: true, subtree: true })
    );
  }, blocking);
  await openApp(page, { timeout: 120000 });
  await page.evaluate(
    (scene) => Object.assign(window.__sceneTest, scene),
    scene
  );
  await find(page, "Board");
  return page;
};
// Choose `view`, noting when
const chooseNoted = (page, view) =>
  page.evaluate((view) => {
    window.__chosenAt = performance.now();
    const r = window.app.$settingsRegistry;
    return r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), view);
  }, view);
// Some frames painted
const frames = (page, count = 10) =>
  page.evaluate(
    (count) =>
      new Promise((resolve) => {
        const step = (left) =>
          left ? requestAnimationFrame(() => step(left - 1)) : resolve();
        step(count);
      }),
    count
  );
const appErrors = (page) =>
  page.errors.filter((message) => !/Game not found/.test(message));
const indication = (page) => page.locator(".board-scene-loading");
const twoD = (page) => page.locator(".board-container");

test.describe("while 3D gets ready", () => {
  test("the 2D board stays, with progress over it, until the first 3D frame", async ({
    page: shared,
  }) => {
    test.skip(!(await hasWebGL(shared)), "no WebGL");
    const page = await heldPage(shared.context(), { scene: CHEAP_SCENE });
    try {
      await page.evaluate(() => (window.__holdCompile = true));
      await chooseNoted(page, "3d");
      await expect(indication(page)).toBeVisible({ timeout: 30000 });
      // Determinate: steps done of all
      await expect(page.locator(".board-scene-progress")).toHaveCount(1);
      await expect(twoD(page)).toBeVisible();
      await expect(showing(page)).toHaveCount(0);
      const at = await page.evaluate(() => ({
        chosen: window.__chosenAt,
        indicated: window.__indicatedAt,
      }));
      expect(at.indicated).toHaveLength(1);
      console.log(
        `indication put in ${Math.round(
          at.indicated[0] - at.chosen
        )} ms after choosing 3D`
      );
      expect(at.indicated[0] - at.chosen).toBeGreaterThanOrEqual(290);
      // Still there, the 2D board under it, for as long as it compiles
      await frames(page, 30);
      await expect(indication(page)).toBeVisible();
      await expect(twoD(page)).toBeVisible();
      await expect(showing(page)).toHaveCount(0);
      await page.evaluate(() => (window.__holdCompile = false));
      await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
      await expect(indication(page)).toHaveCount(0, { timeout: 10000 });
      expect(appErrors(page)).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test("an entry quicker than the threshold shows no indication", async ({
    page: shared,
  }) => {
    test.skip(!(await hasWebGL(shared)), "no WebGL");
    // (the threshold, as the test sets it: longer than this entry)
    const page = await heldPage(shared.context(), {
      scene: { ...CHEAP_SCENE, indicationDelay: 600000 },
    });
    try {
      await page.evaluate(() => (window.__holdCompile = true));
      await chooseNoted(page, "3d");
      await expect
        .poll(() => page.evaluate(() => window.__contexts.length > 0))
        .toBe(true);
      await frames(page, 30);
      await page.evaluate(() => (window.__holdCompile = false));
      await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
      expect(await page.evaluate(() => window.__indicatedAt)).toEqual([]);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test("choosing 2D while it compiles cancels it cleanly", async ({
    page: shared,
  }) => {
    test.skip(!(await hasWebGL(shared)), "no WebGL");
    const page = await heldPage(shared.context(), {
      scene: { ...CHEAP_SCENE, releaseDelay: 0 },
    });
    try {
      await page.evaluate(() => (window.__holdCompile = true));
      await chooseNoted(page, "3d");
      await expect(indication(page)).toBeVisible({ timeout: 30000 });
      await chooseNoted(page, "2d");
      await expect(indication(page)).toHaveCount(0, { timeout: 10000 });
      await page.evaluate(() => (window.__holdCompile = false));
      // Long enough for what was held to have finished, had it gone on
      await frames(page, 60);
      await expect(showing(page)).toHaveCount(0);
      await expect(twoD(page)).toBeVisible();
      expect(
        await page.evaluate(() => window.app.$store.state.ui.board3D)
      ).toBe(false);
      expect(appErrors(page)).toEqual([]);
      // And 3D again is made afresh
      await chooseNoted(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
      expect(appErrors(page)).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test("a context lost while it compiles is handled as at any time", async ({
    page: shared,
  }) => {
    test.skip(!(await hasWebGL(shared)), "no WebGL");
    const page = await heldPage(shared.context(), { scene: CHEAP_SCENE });
    try {
      await page.evaluate(() => (window.__holdCompile = true));
      await chooseNoted(page, "3d");
      await expect(indication(page)).toBeVisible({ timeout: 30000 });
      await expect.poll(() => find(page, "BoardScene")).toBe(true);
      const lose = await page.evaluate(() => {
        const gl = window.__vm.BoardScene.$el.getContext("webgl2");
        window.__lose = gl.getExtension("WEBGL_lose_context");
        if (window.__lose) window.__lose.loseContext();
        return Boolean(window.__lose);
      });
      test.skip(!lose, "this browser can't lose a context on request");
      await expect
        .poll(() => page.evaluate(() => window.__vm.Board.sceneState))
        .toBe("lost");
      await expect(showing(page)).toHaveCount(0);
      await expect(twoD(page)).toBeVisible();
      await page.evaluate(() => {
        window.__holdCompile = false;
        window.__lose.restoreContext();
      });
      await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
      await expect(indication(page)).toHaveCount(0, { timeout: 10000 });
      expect(appErrors(page)).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test("without parallel compiles, the indication is painted before the compile", async ({
    page: shared,
  }) => {
    test.skip(!(await hasWebGL(shared)), "no WebGL");
    const page = await heldPage(shared.context(), {
      blocking: true,
      scene: CHEAP_SCENE,
    });
    try {
      await chooseNoted(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
      const seen = await page.evaluate(() => ({
        indicated: window.__indicatedAt,
        compiled: window.__compiledAt,
        frames: window.__frames,
      }));
      expect(seen.indicated).toHaveLength(1);
      expect(seen.compiled).not.toBeNull();
      expect(
        seen.frames.filter((t) => t > seen.indicated[0] && t < seen.compiled)
          .length
      ).toBeGreaterThanOrEqual(1);
      await expect(indication(page)).toHaveCount(0, { timeout: 10000 });
      expect(appErrors(page)).toEqual([]);
    } finally {
      await page.close();
    }
  });
});

// In a fresh browser, the caches off: from choosing 3D to its first frame,
// no long task over 100 ms but the one that makes the scene (its context
// made in it, under a second) and the first frame's, where the browser
// compiles in parallel
test("the first entry's compile doesn't hold the page up", async ({
  playwright,
  baseURL,
}) => {
  const browser = await freshBrowser(playwright.chromium);
  try {
    const page = await heldPage(browser, {
      scene: { quality: "medium" },
      baseURL,
    });
    const parallel = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      return Boolean(gl && gl.getExtension("KHR_parallel_shader_compile"));
    });
    test.skip(!parallel, "no parallel compiles here");
    await page.evaluate(() => (window.__long = []));
    await chooseNoted(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 240000 });
    const seen = await page.evaluate(() => {
      const shown = performance.now();
      return {
        chosen: window.__chosenAt,
        made: window.__contexts.filter((t) => t >= window.__chosenAt)[0],
        long: window.__long.filter(
          ([start]) => start >= window.__chosenAt && start <= shown
        ),
        shown,
      };
    });
    const made = seen.long.filter(
      ([start, duration]) => start <= seen.made && seen.made <= start + duration
    );
    const others = seen.long.filter((task) => !made.includes(task));
    // The last: the first frame's
    const during = others.slice(0, -1);
    console.log(
      `first entry, medium: shown ${Math.round(
        seen.shown - seen.chosen
      )} ms after choosing; making the scene ${made
        .map(([, d]) => Math.round(d))
        .join(", ")} ms; the first frame ${
        others.length ? Math.round(others[others.length - 1][1]) : "-"
      } ms; long tasks while compiling: ${
        during.map(([, d]) => Math.round(d)).join(", ") || "none"
      }`
    );
    expect(Math.max(0, ...during.map(([, d]) => d))).toBeLessThanOrEqual(100);
    // (and making the scene compiles nothing it waits for)
    expect(Math.max(0, ...made.map(([, d]) => d))).toBeLessThanOrEqual(1000);
  } finally {
    await browser.close();
  }
});

// What the first frame waits for (C): only the programs it draws with; the
// rest are made behind it, off the page's thread, each frame held (not
// drawn, the scene's clock held with it) until those it draws with are
// ready. In a fresh browser with the caches off, at `quality`, on `theme`
// with `ptn`: { browser, page, programs (linked before the scene showed),
// ms (choosing 3D to the scene shown) }. `split` false: every program
// before the first frame, as before.
const enterFresh = async (
  playwright,
  baseURL,
  { quality = "medium", theme = null, ptn = null, split = true } = {}
) => {
  const browser = await freshBrowser(playwright.chromium);
  const page = await browser.newPage({ baseURL });
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.addInitScript(recordPrograms);
  await page.addInitScript(
    ([quality, split]) => (window.__sceneTest = { quality, split }),
    [quality, split]
  );
  await page.goto("/", { timeout: 120000 });
  await page.waitForFunction(
    () => window.app && window.app.$store && window.app.$game,
    null,
    { timeout: 120000 }
  );
  if (ptn) {
    await page.evaluate(
      (ptn) => window.app.$store.dispatch("game/ADD_GAME", { ptn, name: "t" }),
      ptn
    );
  }
  if (theme) {
    await page.evaluate(
      (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
      theme
    );
  }
  await page.evaluate(() => (window.__programs.chosen = performance.now()));
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 240000 });
  await find(page, "Board");
  await find(page, "BoardScene");
  const entry = await page.evaluate(() => {
    const log = window.__programs;
    return {
      programs: log.links.filter((link) => link.at <= log.shown).length,
      ms: log.shown - log.chosen,
    };
  });
  return { browser, page, ...entry };
};
const sceneStats = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.stats());
// Once nothing more is made behind the first frame
const backgroundDone = (page) =>
  expect
    .poll(async () => (await sceneStats(page)).background, {
      timeout: 240000,
      intervals: [250],
    })
    .toBe(false);

test.describe("what the first frame waits for", () => {
  test("only the programs it draws with, the rest made behind it", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page, programs, ms } = await enterFresh(
      playwright,
      baseURL
    );
    try {
      const shown = await sceneStats(page);
      await backgroundDone(page);
      const done = await sceneStats(page);
      console.log(
        `first entry, medium: ${programs} programs before the scene showed (${Math.round(
          ms
        )} ms), ${done.programs} once all are made; ${
          done.heldFrames
        } frames held, ${done.framePrograms} programs made in a frame`
      );
      expect(shown.background, "the rest still being made").toBe(true);
      expect(programs).toBeLessThanOrEqual(BARS.medium.split);
      // None in a frame shown after the first, nor once all are made
      expect(done.framePrograms).toBe(0);
      expect(done.programs).toBeGreaterThan(programs);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
      );
      expect((await sceneStats(page)).programs).toBe(done.programs);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test("moves played at once after the entry wait for their programs, unjumped", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
    });
    try {
      // Each move: from playing it to the frame that first draws it (held
      // while its programs are made), and whether that frame drew its start
      // (the piece still moving), not where the clock would have had it
      const play = (ply) =>
        page.evaluate(async (ply) => {
          const scene = window.__vm.BoardScene.scene;
          const before = scene.stats();
          const at = performance.now();
          window.app.$store.dispatch("game/INSERT_PLY", ply);
          await new Promise((resolve) => {
            const step = () =>
              scene.stats().frames > before.frames
                ? resolve()
                : requestAnimationFrame(step);
            step();
          });
          const after = scene.stats();
          return {
            ply,
            ms: Math.round(performance.now() - at),
            held: after.heldFrames - before.heldFrames,
            moving: after.moving,
            background: before.background,
          };
        }, ply);
      const seen = [];
      for (const ply of ["Sb2", "Cb3", "e1", "c4-"]) {
        seen.push(await play(ply));
        await expect
          .poll(async () => (await sceneStats(page)).moving, {
            timeout: 60000,
          })
          .toBe(0);
      }
      console.log(
        seen
          .map(
            ({ ply, ms, held, background }) =>
              `${ply}: drawn ${ms} ms after (${held} frames held${
                background ? ", the rest still being made" : ""
              })`
          )
          .join("; ")
      );
      seen.forEach(({ ply, moving }) =>
        expect(moving, `${ply} drawn from its start`).toBeGreaterThan(0)
      );
      expect((await sceneStats(page)).framePrograms).toBe(0);
      await backgroundDone(page);
      expect((await sceneStats(page)).framePrograms).toBe(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test("a see-through theme entered first", async ({ playwright, baseURL }) => {
    const { browser, page, programs } = await enterFresh(playwright, baseURL, {
      theme: "aether",
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
    });
    try {
      await backgroundDone(page);
      const done = await sceneStats(page);
      console.log(
        `aether, medium: ${programs} programs before the scene showed, ${done.programs} once all are made`
      );
      expect(done.framePrograms).toBe(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test("a tier chosen while the rest are made", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL);
    try {
      expect((await sceneStats(page)).background).toBe(true);
      await page.evaluate(() =>
        window.app.$store.dispatch("ui/SET_UI", ["board3DQuality", "low"])
      );
      await expect
        .poll(
          () =>
            page.evaluate(() =>
              window.__vm.Board.sceneCompiling
                ? null
                : window.__vm.BoardScene.scene.stats().quality.tier
            ),
          { timeout: 240000 }
        )
        .toBe("low");
      await backgroundDone(page);
      const done = await sceneStats(page);
      expect(done.framePrograms).toBe(0);
      await page.evaluate(() =>
        window.app.$store.dispatch("game/INSERT_PLY", "a1")
      );
      await expect
        .poll(async () => (await sceneStats(page)).moving, { timeout: 60000 })
        .toBe(0);
      expect((await sceneStats(page)).programs).toBe(done.programs);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});
