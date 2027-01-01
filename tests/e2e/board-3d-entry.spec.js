// @ts-check
// The first entry to 3D (BoardScene.vue, scene3d/tiers.js): what is
// compiled before its first frame, in a fresh browser with the shader
// caches defeated
const { test, expect } = require("@playwright/test");
const { openApp } = require("./helpers");
const { seedSuggestions } = require("./analysis-helpers");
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

// The graphics card's flags, where the run asks for it: GPU=1's are
// playwright.config.js's own
const GPU_ARGS = [
  ...(process.env.GPU
    ? require("../playwright.config").use.launchOptions.args
    : []),
  ...(process.env.WEBGL_ARGS || "").split(" ").filter(Boolean),
];

// A browser of its own, as the specs' (GPU or WEBGL_ARGS where given), with
// the caches off
const freshBrowser = (browserType) =>
  browserType.launch({
    args: ["--disable-web-security", ...GPU_ARGS, ...CACHE_OFF_ARGS],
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
    // (keeping the type createShader gave it: a vertex shader translated
    // as a fragment one fails, and reads as not GLSL)
    const made = sources.get(shader);
    sources.set(shader, { source, type: made ? made.type : null });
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

// The bars: what the first entry compiles before its first frame, which
// waits only for what it draws (the rest made behind it), at each tier
// (ANGLE on the GPU, measured at 62b2c603, whose counts are f49d6b8f's own:
// low 15 programs, 314025 characters, 74 reads; medium 16, 347791, 86;
// high 16, 347787, 86), with room for a little growth: two programs more, a
// tenth more source and texture reads.
// (All of it before the first frame, at 251ab052, the fragment shaders
// alone, as the vertex ones were not translated then: low 31, 538990, 114;
// medium 36, 867141, 185; high 38, 993797, 343.) 21fa8a43's shadow taps, a
// constant bound of 32 with a break, read 1819, 2510 and 2978 then, and fail
// them.
const BARS = {
  low: { programs: 17, length: 345400, reads: 81 },
  medium: { programs: 18, length: 382600, reads: 95 },
  high: { programs: 18, length: 382600, reads: 95 },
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
    await find(page, "BoardScene");
    const seen = await page.evaluate(() => {
      const shown = performance.now();
      return {
        chosen: window.__chosenAt,
        made: window.__contexts.filter((t) => t >= window.__chosenAt)[0],
        // (when the scene drew its first frame)
        drawn: window.__vm.BoardScene.scene.stats().firstFrameAt,
        long: window.__long.filter(
          ([start]) => start >= window.__chosenAt && start <= shown
        ),
        shown,
      };
    });
    const within =
      (at) =>
      ([start, duration]) =>
        start <= at && at <= start + duration;
    const made = seen.long.filter(within(seen.made));
    // The first frame's, the one its draw lies in
    const drawn = seen.long.filter(within(seen.drawn));
    const during = seen.long.filter(
      (task) => !made.includes(task) && !drawn.includes(task)
    );
    console.log(
      `first entry, medium: shown ${Math.round(
        seen.shown - seen.chosen
      )} ms after choosing; making the scene ${made
        .map(([, d]) => Math.round(d))
        .join(", ")} ms; the first frame ${
        drawn.map(([, d]) => Math.round(d)).join(", ") || "under 50"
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

// In the page, before the app: every shader compiled (window.__compiles:
// { at, behind, moving }), `behind` where the background made it (tiers.js
// prepareTier's look, or need, for a frame or a move), off the page's
// thread; any other is made where three.js waits for it
const recordCompiles = () => {
  window.__compiles = [];
  const P = WebGL2RenderingContext.prototype;
  const compileShader = P.compileShader;
  P.compileShader = function (shader) {
    // (the whole stack: the background's frames lie deep under three.js's)
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 60;
    const stack = new Error().stack || "";
    Error.stackTraceLimit = limit;
    const behind = /\bat (look|need) \([^)]*tiers\.js/.test(stack);
    // (begun by the background in its own order, not for a frame or a move)
    const look = /\bat look \([^)]*tiers\.js/.test(stack);
    // (how many pieces the scene was moving as it began, how many frames
    // it had drawn, and whether the view was being turned)
    let moving = null;
    let frames = null;
    let turning = null;
    try {
      ({ moving, frames } = window.__vm.BoardScene.scene.stats());
      turning = window.__vm.Board.viewGesture;
    } catch (error) {
      // (no scene yet)
    }
    window.__compiles.push({
      at: performance.now(),
      behind,
      look,
      moving,
      frames,
      turning,
      // (where it was made, for the message of a test it fails)
      ...(behind
        ? {}
        : {
            from: stack
              .split("\n")
              .slice(2, 12)
              .map((line) => line.replace(/\(.*\/(src|node_modules)\//, "($1/"))
              .join(" < "),
          }),
    });
    return compileShader.call(this, shader);
  };
  // And every timer or frame the background asks for (window.__polls)
  window.__polls = [];
  const fromTiers = () => /tiers\.js/.test(new Error().stack || "");
  const setTimer = window.setTimeout;
  window.setTimeout = function (...args) {
    if (fromTiers()) window.__polls.push(performance.now());
    return setTimer.apply(this, args);
  };
  const askFrame = window.requestAnimationFrame;
  window.requestAnimationFrame = function (...args) {
    if (fromTiers()) window.__polls.push(performance.now());
    return askFrame.apply(this, args);
  };
};

// What the first frame waits for (C): only the programs it draws with; the
// rest are made behind it, off the page's thread, none begun while anything
// animates; a move that needs one not yet ready waits for it, and a frame
// leaves out what would first show with one. In a fresh browser with the
// caches off, at `quality`, on `theme` with `ptn`, the scene's test options
// `scene` besides, `back` plies back from the end of `ptn`: { browser, page, programs (linked before the scene
// showed), ms (choosing 3D to the scene shown) }. `split` false: every
// program before the first frame, as before.
const enterFresh = async (
  playwright,
  baseURL,
  {
    quality = "medium",
    theme = null,
    ptn = null,
    back = 0,
    split = true,
    scene = {},
    ui = {},
  } = {}
) => {
  const browser = await freshBrowser(playwright.chromium);
  const page = await browser.newPage({ baseURL });
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.addInitScript(recordPrograms);
  await page.addInitScript(recordCompiles);
  await page.addInitScript(
    ([quality, split, scene]) =>
      (window.__sceneTest = { quality, split, ...scene }),
    [quality, split, scene]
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
  if (back) {
    await page.evaluate(
      (times) => window.app.$store.dispatch("game/PREV", { times }),
      back
    );
  }
  if (theme) {
    await page.evaluate(
      (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
      theme
    );
  }
  // (settings, before 3D is chosen)
  for (const [key, value] of Object.entries(ui)) {
    await page.evaluate(
      (pair) => window.app.$store.dispatch("ui/SET_UI", pair),
      [key, value]
    );
  }
  await page.evaluate(() => (window.__programs.chosen = performance.now()));
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 240000 });
  await find(page, "Board");
  await find(page, "BoardScene");
  // (the board eases from 2D into 3D as the scene shows, every piece moving)
  await page.waitForFunction(() => !window.__vm.BoardScene.viewEasing());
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

// Plays `ply` (at `timeScale`) and follows it to rest, frame drawn by
// frame: { at (when played, performance.now()), before (each piece's place
// then, by id), frames ([{ t, moving, faded, pieces }] for each frame drawn, the
// pieces' places as drawn in it), stats (the scene's then), landings,
// compiles (window.__compiles since it was played) }. `speed`: Animation
// Speed set to it once the ply is played (while the move waits, if it does).
// `theme`: that theme chosen three frames into the move's way (edited:
// stats then).
const followMove = (
  page,
  ply,
  { timeScale = 1, speed = null, theme = null } = {}
) =>
  page.evaluate(
    async ([ply, timeScale, speed, theme]) => {
      const scene = window.__vm.BoardScene.scene;
      scene.setTimeScale(timeScale);
      const place = () =>
        Object.fromEntries(
          scene.snapshot().pieces.map(({ id, x, y, z }) => [id, [x, y, z]])
        );
      const before = place();
      const compiles = window.__compiles.length;
      let last = scene.stats().frames;
      const frames = [];
      const at = performance.now();
      const played = window.app.$store.dispatch("game/INSERT_PLY", ply);
      if (speed) {
        played.then(() =>
          window.app.$store.dispatch("ui/SET_UI", ["animationSpeed", speed])
        );
      }
      let edited = null;
      let onWay = 0;
      await new Promise((resolve) => {
        const step = () => {
          const stats = scene.stats();
          if (stats.frames !== last) {
            last = stats.frames;
            frames.push({
              t: performance.now(),
              moving: stats.moving,
              faded: stats.faded,
              pieces: place(),
            });
            if (stats.moveStartedAt !== null && stats.moveStartedAt >= at) {
              onWay++;
            }
            if (theme && !edited && onWay >= 3 && stats.moving) {
              edited = stats;
              window.app.$store.dispatch("ui/SET_THEME", theme);
            }
          }
          if (frames.length && !stats.moving) {
            resolve();
          } else {
            requestAnimationFrame(step);
          }
        };
        requestAnimationFrame(step);
      });
      scene.setTimeScale(1);
      return {
        at,
        before,
        frames,
        stats: scene.stats(),
        edited,
        landings: scene.landings(),
        compiles: window.__compiles.slice(compiles),
      };
    },
    [ply, timeScale, speed, theme]
  );
// How far (in squares) the pieces that moved went in each frame drawn, from
// where they were before: [{ t, step }]
const stepsOf = ({ before, frames }) => {
  const ids = Object.keys(before).filter((id) =>
    frames.some((frame) =>
      frame.pieces[id].some((v, i) => Math.abs(v - before[id][i]) > 1e-6)
    )
  );
  let last = before;
  return frames.map(({ t, pieces }) => {
    const step = Math.max(
      0,
      ...ids.map((id) =>
        Math.hypot(...pieces[id].map((v, i) => v - last[id][i]))
      )
    );
    last = pieces;
    return { t, step };
  });
};
// The steps that jump: more than JUMP times as far as both their neighbours
// (the pieces' arcs ease in and out, frame to frame, over a few frames)
const JUMP = 4;
const jumpsOf = (steps) =>
  steps.filter(
    ({ step }, i) =>
      step > 0.02 &&
      step >
        JUMP *
          Math.max(
            i > 0 ? steps[i - 1].step : 0,
            i < steps.length - 1 ? steps[i + 1].step : 0
          )
  );
// (a piece starts from rest: its first step is no jump either)
const moveJumps = (move) => {
  const steps = stepsOf(move);
  const first = steps.findIndex(({ step }) => step > 0);
  return jumpsOf(steps.slice(Math.max(0, first - 1)));
};

// The player's context made a fake one, on the page's clock (window.__born,
// its start); `started`: and every sound started, when it was
// (window.__started, [{ at }], on performance.now()'s clock)
const fakeAudio = (page, { started = false } = {}) =>
  page.evaluate((started) => {
    window.__started = [];
    window.app.$sound.player.setContextFactory(() => {
      const born = performance.now();
      window.__born = born;
      return {
        state: "running",
        get currentTime() {
          return (performance.now() - born) / 1000;
        },
        destination: {},
        resume: () => Promise.resolve(),
        close: () => Promise.resolve(),
        createBuffer: () => ({ copyToChannel() {} }),
        createGain: () => ({ gain: {}, connect() {} }),
        createBufferSource: () => ({
          connect() {},
          start() {
            if (started) window.__started.push({ at: performance.now() });
          },
          stop() {},
        }),
      };
    });
  }, started);
// The last sound asked for: { played (scheduled), at (when it sounds, on
// performance.now()'s clock, or null) }
const lastSound = (page) =>
  page.evaluate(() => {
    const { history } = window.app.$sound.player;
    const last = history[history.length - 1];
    return {
      played: Boolean(last && last.played),
      at:
        last && last.start !== undefined
          ? window.__born + last.start * 1000
          : null,
    };
  });
// Whether the sound a ply asks for is scheduled as its commit asks for it,
// as before, or held (boot/sound.js, while the 3D board may make its move
// wait): { held, delay (s after the play, once scheduled) }
const playHeld = (page, ply) =>
  page.evaluate(async (ply) => {
    const { player } = window.app.$sound;
    const store = window.app.$store;
    let seen = null;
    const stop = store.subscribe(({ type }) => {
      if (type !== "game/INSERT_PLY" || seen) return;
      const last = player.history[player.history.length - 1];
      seen = {
        held: last.start === undefined,
        asked: player.context.currentTime,
      };
    });
    try {
      await store.dispatch("game/INSERT_PLY", ply);
    } finally {
      stop();
    }
    return seen;
  }, ply);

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
      expect(programs).toBeLessThanOrEqual(BARS.medium.programs);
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
      // (each program held back a second: the first move waits, however
      // fast the GPU)
      scene: { programDelay: 1000 },
    });
    try {
      const seen = [];
      for (const ply of ["Sb2", "Cb3", "e1", "c4-"]) {
        const move = await followMove(page, ply);
        const started = move.stats.moveStartedAt;
        seen.push({
          ply,
          background: move.stats.background,
          wait: Math.round(started - move.at),
          frames: move.frames.length,
          jumps: moveJumps(move),
          compiles: move.compiles.filter(({ behind }) => !behind),
        });
      }
      console.log(
        seen
          .map(
            ({ ply, wait, frames }) =>
              `${ply}: started ${wait} ms after it was played, ${frames} frames`
          )
          .join("; ")
      );
      seen.forEach(({ ply, jumps, compiles, frames }) => {
        expect(frames, `${ply} drawn on its way`).toBeGreaterThan(3);
        expect(jumps, `${ply}'s frame-to-frame jumps`).toEqual([]);
        expect(compiles, `${ply}: compiles on the page's thread`).toEqual([]);
      });
      // (played while the rest were made, and one at least waited for them)
      expect(seen[0].background, "the rest still being made").toBe(true);
      expect(
        (await sceneStats(page)).waitedMoves,
        "moves that waited"
      ).toBeGreaterThan(0);
      expect((await sceneStats(page)).framePrograms).toBe(0);
      await backgroundDone(page);
      expect((await sceneStats(page)).framePrograms).toBe(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A move whose pieces need a program still being made (the faded look of
  // a piece buried past the carry limit, never drawn before, its readiness
  // held back `programDelay` ms): its pieces stay where they are until it
  // is ready, then it runs from its start, whole, evenly, and its landing
  // sounds as it lands
  test("a move whose program is still being made starts late, whole, and lands with its sound", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2',
      scene: { programDelay: 1500 },
    });
    try {
      // The player's context, a fake one on the page's clock
      await fakeAudio(page);
      expect((await sceneStats(page)).background).toBe(true);
      const move = await followMove(page, "b1<");
      const { stats } = move;
      const started = stats.moveStartedAt;
      const sound = (await lastSound(page)).at;
      const lands = started + move.landings[0] * 1000;
      console.log(
        `waited ${Math.round(started - move.at)} ms (longest ${Math.round(
          stats.longestWait
        )}); lands ${Math.round(lands - move.at)} ms after it was played, ` +
          `sounds ${Math.round(sound - move.at)} ms after`
      );
      expect(stats.waitedMoves, "the move waited").toBe(1);
      expect(started - move.at).toBeGreaterThan(1000);
      // Nothing moved while it waited
      const waiting = move.frames.filter(({ t }) => t < started);
      expect(waiting.length, "frames drawn while it waited").toBeGreaterThan(0);
      waiting.forEach(({ pieces }) => expect(pieces).toEqual(move.before));
      // Then the whole of it, evenly
      expect(moveJumps(move)).toEqual([]);
      expect(
        move.frames.filter(({ t }) => t >= started).length,
        "frames on its way"
      ).toBeGreaterThan(5);
      // Its landing sounds as it lands
      expect(sound).not.toBeNull();
      expect(Math.abs(sound - lands)).toBeLessThan(40);
      expect(stats.framePrograms).toBe(0);
      expect(move.compiles.filter(({ behind }) => !behind)).toEqual([]);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A move waiting for its program, nothing else moving: the scene draws
  // no frame of an unchanged picture at the display's rate meanwhile, only
  // as it looks whether the move may start
  test("a waiting move does not redraw an unchanged picture every frame", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2',
      scene: { programDelay: 1500 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        const played = performance.now();
        await window.app.$store.dispatch("game/INSERT_PLY", "b1<");
        await frame();
        await frame();
        const from = scene.stats().frames;
        let ticks = 0;
        while (scene.stats().moveStartedAt < played) {
          await frame();
          ticks++;
        }
        return {
          ticks,
          frames: scene.stats().frames - from,
          waited: scene.stats().waitedMoves,
        };
      });
      console.log(
        `${run.frames} frames drawn in ${run.ticks} of the display's while it waited`
      );
      expect(run.waited, "the move waited").toBe(1);
      expect(run.ticks, "the display's frames while it waited").toBeGreaterThan(
        30
      );
      expect(run.frames, "frames drawn while it waited").toBeLessThan(
        run.ticks / 2
      );
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A waiting move's own faded look (the stack's foot buried past the carry
  // limit) is put off with it: drawn as its piece lands, not before
  test("a waiting move's faded look comes as it lands", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2',
      scene: { programDelay: 1500 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const move = await followMove(page, "b1<");
      const started = move.stats.moveStartedAt;
      const lands = started + move.landings[move.landings.length - 1] * 1000;
      const early = move.frames.filter(
        ({ t, faded }) => t < lands - 1000 / 60 && faded > 0
      );
      console.log(
        `waited ${Math.round(
          started - move.at
        )} ms; faded first drawn ${Math.round(
          (move.frames.find(({ faded }) => faded > 0) || { t: NaN }).t - lands
        )} ms from its landing`
      );
      expect(move.stats.waitedMoves, "the move waited").toBe(1);
      expect(early, "faded before it lands").toEqual([]);
      expect(move.frames[move.frames.length - 1].faded).toBeGreaterThan(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // Animation Speed changed while the move waits: the move runs at the new
  // speed, and its landing sounds as it lands
  test("a speed changed while a move waits is its sound's too", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2',
      scene: { programDelay: 1500 },
    });
    try {
      await fakeAudio(page);
      expect((await sceneStats(page)).background).toBe(true);
      const move = await followMove(page, "b1<", { speed: 2 });
      const started = move.stats.moveStartedAt;
      const sound = (await lastSound(page)).at;
      // (its whole way at twice the speed)
      const lands = started + (move.landings[0] * 1000) / 2;
      console.log(
        `waited ${Math.round(started - move.at)} ms; lands ${Math.round(
          lands - move.at
        )} ms after it was played, sounds ${Math.round(
          sound - move.at
        )} ms after`
      );
      expect(move.stats.waitedMoves, "the move waited").toBe(1);
      expect(sound).not.toBeNull();
      expect(Math.abs(sound - lands)).toBeLessThan(40);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // While a move may wait, its sound is held as it is asked for, and given
  // when its pieces are; outside 3D, and once the rest are made, it is
  // scheduled as it is asked for, as ever
  test("a move's sound is held only while a move may wait", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
    });
    try {
      await fakeAudio(page);
      expect((await sceneStats(page)).background).toBe(true);
      const during = await playHeld(page, "e1");
      expect(during.held, "held while the rest are made").toBe(true);
      // (and given as its pieces move)
      await expect
        .poll(async () => (await lastSound(page)).played, { timeout: 60000 })
        .toBe(true);
      await backgroundDone(page);
      const after = await playHeld(page, "e2");
      expect(after.held, "held once all are made").toBe(false);
      await choose(page, "2d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      const outside = await playHeld(page, "e3");
      expect(outside.held, "held outside 3D").toBe(false);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A sound held that no change of the pieces takes sounds on the next
  // tick, as long after it was asked for as it asked
  test("a held sound no move takes is given on the next tick", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL);
    try {
      await fakeAudio(page);
      expect((await sceneStats(page)).background).toBe(true);
      const sound = await page.evaluate(async () => {
        const { player } = window.app.$sound;
        player.play([{ name: "flat" }], { delay: 0.3, held: true });
        const asked = performance.now();
        const at = () => player.history[player.history.length - 1].start;
        const held = at() === undefined;
        await new Promise((resolve) => setTimeout(resolve, 0));
        return {
          held,
          offset:
            at() === undefined ? null : window.__born + at() * 1000 - asked,
        };
      });
      expect(sound.held, "held as it is asked for").toBe(true);
      expect(sound.offset, "given on the next tick").not.toBeNull();
      expect(Math.abs(sound.offset - 300)).toBeLessThan(5);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A sound that can't be made (no such sound), held and given on the
  // next tick, made on the page's thread: reported, never a page error
  test("a sound that can't be made is reported, not thrown", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL);
    try {
      await fakeAudio(page);
      const reported = [];
      page.on("console", (message) => {
        if (message.type() === "error") reported.push(message.text());
      });
      await page.evaluate(async () => {
        const { player } = window.app.$sound;
        player.play([{ name: "nothing" }], { held: true });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await expect
        .poll(() => reported.some((text) => /nothing/.test(text)))
        .toBe(true);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A move waiting for its program when 3D is left, or its context lost:
  // its landing is never heard (it was not seen)
  for (const how of ["3D left", "the context lost"]) {
    test(`a waiting move's sound is dropped with it: ${how}`, async ({
      playwright,
      baseURL,
    }) => {
      const { browser, page } = await enterFresh(playwright, baseURL, {
        ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2',
        scene: { programDelay: 1500 },
      });
      try {
        await fakeAudio(page);
        expect((await sceneStats(page)).background).toBe(true);
        const waiting = await page.evaluate(async () => {
          await window.app.$store.dispatch("game/INSERT_PLY", "b1<");
          await window.app.$nextTick();
          return window.__vm.BoardScene.scene.stats().waitedMoves;
        });
        // (waiting, not yet started, its sound held)
        expect(waiting, "started").toBe(0);
        expect(
          await page.evaluate(() => window.__vm.BoardScene.heldSounds.length),
          "sounds held"
        ).toBeGreaterThan(0);
        if (how === "3D left") {
          await choose(page, "2d");
          await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
        } else {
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
        }
        await frames(page, 30);
        expect((await lastSound(page)).played, "heard").toBe(false);
        expect(appErrors(page)).toEqual([]);
      } finally {
        await browser.close();
      }
    });
  }

  // A move waiting for its program, cut before it starts (by a turn, a step
  // of the wheel, another game): its pieces are put down without it, its
  // landing sounds as it was asked for (at once, where that is past), as an
  // unanimated move's does, never later, and nothing is left waiting
  for (const how of ["a turn", "a step back", "another game"]) {
    test(`a waiting move cut by ${how} sounds no later, and leaves nothing waiting`, async ({
      playwright,
      baseURL,
    }) => {
      const { browser, page } = await enterFresh(playwright, baseURL, {
        ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2',
        scene: { programDelay: 1500 },
      });
      try {
        await fakeAudio(page);
        expect((await sceneStats(page)).background).toBe(true);
        const cut = await page.evaluate(async (how) => {
          const { $store } = window.app;
          const { player } = window.app.$sound;
          const vm = window.__vm.BoardScene;
          // (as its commit asks for its sound)
          let asked = null;
          const stop = $store.subscribe(({ type }) => {
            if (type === "game/INSERT_PLY" && asked === null) {
              asked = performance.now();
            }
          });
          await $store.dispatch("game/INSERT_PLY", "b1<");
          stop();
          await window.app.$nextTick();
          const request = player.history[player.history.length - 1];
          const waiting = {
            started: vm.scene.stats().waitedMoves,
            held: vm.heldSounds.length,
          };
          if (how === "a turn") {
            await $store.dispatch("ui/ROTATE_RIGHT");
          } else if (how === "a step back") {
            await $store.dispatch("game/PREV", {});
          } else {
            await $store.dispatch("game/ADD_GAME", {
              ptn: '[Size "4"]\n\n1. a1 d4',
              name: "u",
            });
          }
          await window.app.$nextTick();
          return {
            waiting,
            due: asked + request.at * 1000,
            at: performance.now(),
          };
        }, how);
        // (waiting, not yet started, its sound held)
        expect(cut.waiting.started, "started").toBe(0);
        expect(cut.waiting.held, "sounds held").toBeGreaterThan(0);
        await expect
          .poll(async () => (await lastSound(page)).played, { timeout: 10000 })
          .toBe(true);
        const sound = (await lastSound(page)).at;
        console.log(
          `cut ${Math.round(cut.at - cut.due)} ms from when it would land` +
            ` unanimated; sounds ${Math.round(sound - cut.at)} ms after it`
        );
        expect(sound - Math.max(cut.due, cut.at)).toBeLessThan(40);
        // Nothing left waiting: the rest are made with no further input
        await backgroundDone(page);
        expect(
          await page.evaluate(() => window.__vm.BoardScene.heldSounds.length)
        ).toBe(0);
        expect(appErrors(page)).toEqual([]);
      } finally {
        await browser.close();
      }
    });
  }

  // A move that takes over a piece in flight and must wait for a program:
  // the piece never stands still in the air meanwhile. It flies on with
  // the motion it had, lands, and the waiting move then runs whole from
  // where it lies, evenly
  test("a piece in flight taken over by a waiting move flies on, then the move runs whole", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2 7. b1<',
      // (entered three plies back: before 6. b1, its faded foot never shown)
      back: 3,
      scene: { programDelay: 1500 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        const place = () =>
          Object.fromEntries(
            scene.snapshot().pieces.map(({ id, x, y, z }) => [id, [x, y, z]])
          );
        const compiles = window.__compiles.length;
        const before = place();
        const frames = [];
        let last = scene.stats().frames;
        const record = () => {
          const stats = scene.stats();
          if (stats.frames === last) return stats;
          last = stats.frames;
          frames.push({
            t: performance.now(),
            clock: stats.clockDrawn,
            pieces: place(),
          });
          return stats;
        };
        // A flat from the reserve onto b1, slowed to four times its length:
        // three frames into its flight, two plies on take it over onto a1,
        // burying the stack's foot past the carry limit (its faded look
        // still being made)
        scene.setTimeScale(0.25);
        await $store.dispatch("game/NEXT", {});
        // (three frames on its way: moved in each)
        let flying = null;
        let flown = 0;
        while (flown < 3) {
          await frame();
          const count = frames.length;
          record();
          if (frames.length === count || count === 0) continue;
          const was = frames[count - 1].pieces;
          const now = frames[count].pieces;
          const moved = Object.keys(now).find((id) =>
            now[id].some((v, i) => Math.abs(v - was[id][i]) > 1e-6)
          );
          if (moved && (flying === null || moved === flying)) {
            flying = moved;
            flown++;
          } else {
            flown = 0;
          }
        }
        const takenAt = performance.now();
        const waited = scene.stats().waitedMoves;
        await $store.dispatch("game/NEXT", { times: 2 });
        await window.app.$nextTick();
        const taken = frames.length;
        for (;;) {
          await frame();
          const stats = record();
          if (
            stats.waitedMoves > waited &&
            stats.moveStartedAt >= takenAt &&
            !stats.moving
          ) {
            break;
          }
        }
        scene.setTimeScale(1);
        const stats = scene.stats();
        return {
          before,
          frames,
          flying,
          taken,
          takenAt,
          startedAt: stats.moveStartedAt,
          stats,
          compiles: window.__compiles.slice(compiles),
        };
      });
      const { frames, flying, taken, startedAt } = run;
      // The piece taken over, frame by frame while the move waited
      const waiting = [];
      for (let i = taken; i < frames.length && frames[i].t < startedAt; i++) {
        // (a frame drawn again while the clock stood still shows no landing)
        if (frames[i].clock - frames[i - 1].clock < 1e-6) continue;
        const from = frames[i - 1].pieces[flying];
        const to = frames[i].pieces[flying];
        waiting.push(Math.hypot(...to.map((v, k) => v - from[k])));
      }
      const landed = waiting.findIndex((step) => step < 1e-6);
      console.log(
        `waited ${Math.round(startedAt - run.takenAt)} ms; ${
          waiting.length
        } frames meanwhile, the piece taken over flying in ${
          landed < 0 ? waiting.length : landed
        } of them`
      );
      expect(startedAt - run.takenAt, "the move waited").toBeGreaterThan(500);
      expect(waiting.length, "frames drawn while it waited").toBeGreaterThan(0);
      // (flying on, the rest of its way, then down where it was going, and
      // still there: it had flown three frames of a second or more)
      expect(landed, "frames it flew on in").not.toBe(0);
      expect(
        landed < 0 ? waiting.length : landed,
        "frames it flew on in"
      ).toBeGreaterThan(10);
      if (landed > 0) {
        expect(waiting.slice(landed).every((step) => step < 1e-6)).toBe(true);
      }
      // Then the whole of the move, evenly
      expect(
        frames.filter(({ t }) => t >= startedAt).length,
        "frames on its way"
      ).toBeGreaterThan(5);
      // (as far as the scene's clock went from frame to frame: a frame the
      // page was late with shows the pieces as much further on)
      const speeds = stepsOf(run).map(({ t, step }, i) => ({
        t,
        step,
        passed: i > 0 ? frames[i].clock - frames[i - 1].clock : 0,
      }));
      const evenly = ({ t }) => {
        const i = speeds.findIndex((frame) => frame.t === t);
        const speed = (frame) =>
          frame && frame.passed > 1e-6 ? frame.step / frame.passed : 0;
        return (
          speeds[i].passed > 1e-6 &&
          speed(speeds[i]) <=
            JUMP * Math.max(speed(speeds[i - 1]), speed(speeds[i + 1]))
        );
      };
      expect(moveJumps(run).filter((jump) => !evenly(jump))).toEqual([]);
      expect(run.compiles.filter(({ behind }) => !behind)).toEqual([]);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // As above, with the unplayed pieces hidden (once the flat is on its
  // way): the move put off places a new piece (a2), which is not shown
  // before the move starts
  test("a move put off whole shows no new piece before it starts", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2 7. b1<',
      back: 3,
      scene: { programDelay: 1500 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        const ids = () => scene.snapshot().pieces.map(({ id }) => id);
        const frames = [];
        let last = scene.stats().frames;
        const record = () => {
          const stats = scene.stats();
          if (stats.frames === last) return stats;
          last = stats.frames;
          frames.push({ t: performance.now(), ids: ids() });
          return stats;
        };
        scene.setTimeScale(0.25);
        const played = performance.now();
        await $store.dispatch("game/NEXT", {});
        let onWay = 0;
        while (onWay < 3) {
          await frame();
          const count = frames.length;
          const stats = record();
          if (
            frames.length > count &&
            stats.moving &&
            stats.moveStartedAt >= played
          ) {
            onWay++;
          }
        }
        await $store.dispatch("ui/SET_UI", ["unplayedPieces", false]);
        await window.app.$nextTick();
        await frame();
        record();
        const before = ids();
        const takenAt = performance.now();
        const waited = scene.stats().waitedMoves;
        await $store.dispatch("game/NEXT", { times: 2 });
        await window.app.$nextTick();
        const taken = frames.length;
        for (;;) {
          await frame();
          const stats = record();
          if (
            stats.waitedMoves > waited &&
            stats.moveStartedAt >= takenAt &&
            !stats.moving
          ) {
            break;
          }
        }
        scene.setTimeScale(1);
        return {
          before,
          frames: frames.slice(taken),
          takenAt,
          startedAt: scene.stats().moveStartedAt,
        };
      });
      const waiting = run.frames.filter(({ t }) => t < run.startedAt);
      const after = run.frames.filter(({ t }) => t >= run.startedAt);
      const added = after.length
        ? after[after.length - 1].ids.filter((id) => !run.before.includes(id))
        : [];
      console.log(
        `waited ${Math.round(run.startedAt - run.takenAt)} ms, ${
          waiting.length
        } frames; pieces placed by the move: ${added.join(", ")}`
      );
      expect(waiting.length, "frames drawn while it waited").toBeGreaterThan(0);
      expect(added.length, "pieces the move places").toBeGreaterThan(0);
      expect(
        waiting.filter(({ ids }) => ids.some((id) => added.includes(id)))
          .length,
        "frames showing them before the move starts"
      ).toBe(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A piece in flight while the rest are made: no compile is begun under
  // it, and it moves on evenly, frame to frame
  test("a piece in flight while the rest are made moves evenly, with no compile begun under it", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      // Slowed, for a move of seconds
      const move = await followMove(page, "e1", { timeScale: 0.2 });
      const started = move.stats.moveStartedAt;
      // (begun while it moved: the scene's own count as each began, as a
      // frame's time here is taken after the scene drew it, or a frame on)
      const under = move.compiles.filter(
        ({ at, moving }) => at >= started && moving > 0
      );
      const ended = move.frames[move.frames.length - 1].t;
      console.log(
        `in flight ${Math.round(ended - started)} ms, ${
          move.frames.length
        } frames; compiles begun under it: ${under.length}; the rest ${
          move.stats.background ? "still being made" : "made"
        }`
      );
      // (the rest still being made as it lands: else it was not under it)
      expect(move.stats.background, "the rest still being made").toBe(true);
      expect(under).toEqual([]);
      expect(moveJumps(move)).toEqual([]);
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

// While the rest are made, what moves is never jumped: an edit holds the
// scene's clock from its commit, and its programs the frame, the clock with
// it (and the sounds, however long the edit's own work); a view dragged
// begins no compile, nor a return to 3D before its first frame
test.describe("what moves while the rest are made", () => {
  test("an edit that holds the frame holds the clock, and the sounds", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      scene: { programDelay: 1500 },
    });
    try {
      await fakeAudio(page);
      expect((await sceneStats(page)).background).toBe(true);
      // (the edit's work holds the page up past the landing, as under load:
      // 400 ms, from its commit)
      await page.evaluate(() =>
        window.app.$store.subscribe(({ type }) => {
          if (type !== "ui/SET_THEME") return;
          const until = performance.now() + 400;
          while (performance.now() < until);
        })
      );
      const move = await followMove(page, "e1", { theme: "bubbletron" });
      const { stats, edited } = move;
      expect(edited, "the theme chosen on its way").not.toBeNull();
      const started = stats.moveStartedAt;
      const held = stats.clockHeld - edited.clockHeld;
      const sound = (await lastSound(page)).at;
      const lands = started + move.landings[0] * 1000 + held;
      const steps = stepsOf(move).map(({ step }) => step);
      const largest = steps.indexOf(Math.max(...steps));
      console.log(
        `${
          stats.heldFrames - edited.heldFrames
        } frames held, the clock ${Math.round(held)} ms; lands ${Math.round(
          lands - move.at
        )} ms after it was played, sounds ${Math.round(
          sound - move.at
        )} ms after; largest step ${steps[largest].toFixed(2)} squares (${[
          steps[largest - 1],
          steps[largest + 1],
        ]
          .map((step) => (step === undefined ? "-" : step.toFixed(2)))
          .join(" and ")} beside it, ${Math.round(
          largest > 0 ? move.frames[largest].t - move.frames[largest - 1].t : 0
        )} ms after the frame before)`
      );
      expect(stats.heldFrames, "frames held").toBeGreaterThan(
        edited.heldFrames
      );
      // (from the edit's commit: through its 400 ms, then its programs)
      expect(held, "the clock held through the edit").toBeGreaterThanOrEqual(
        400
      );
      expect(moveJumps(move)).toEqual([]);
      // (and no program made in the frame it goes on in: the glass's
      // places are waited for as the scene is)
      expect(stats.framePrograms, "programs made in a frame").toBe(0);
      expect(sound).not.toBeNull();
      expect(Math.abs(sound - lands)).toBeLessThan(40);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A setting the scene draws, changed after a move is given from rest and
  // before its first frame, holds the clock from the move's start, never
  // from the last frame drawn before it (the time at rest, which would
  // freeze the move as long); a setting it doesn't draw holds nothing
  test("an edit holds the clock from no earlier than the move it holds", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      scene: { programDelay: 1500 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const edits = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        // Whether the scene's clock stands still over 30 ms
        const held = () => {
          const from = scene.now();
          const until = performance.now() + 30;
          while (performance.now() < until);
          return scene.now() === from;
        };
        // At rest: no frame drawn for half a second
        let rest = null;
        while (rest === null || performance.now() - rest.at < 500) {
          const { frames } = scene.stats();
          if (!rest || rest.frames !== frames) {
            rest = { frames, at: performance.now() };
          }
          await frame();
        }
        const before = scene.stats();
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e1");
        await window.app.$nextTick();
        const moving = scene.stats().moving;
        $store.commit("ui/SET_UI", [
          "board3DFadeBuriedOpacity",
          $store.state.ui.board3DFadeBuriedOpacity === 0.5 ? 0.6 : 0.5,
        ]);
        const drawn = {
          moving,
          held: held(),
          setBack: scene.stats().clockSetBack - before.clockSetBack,
        };
        // Then, the move under way, a setting the scene doesn't draw
        for (;;) {
          await frame();
          const stats = scene.stats();
          if (stats.moving && stats.moveStartedAt >= played) break;
        }
        // (a frame or two on: the clock goes on a frame after any hold)
        await frame();
        await frame();
        const was = scene.stats();
        $store.commit("ui/SET_UI", [
          "textTab",
          $store.state.ui.textTab === "notes" ? "openings" : "notes",
        ]);
        const undrawn = {
          moving: scene.stats().moving,
          held: held(),
          clockHeld: scene.stats().clockHeld - was.clockHeld,
          setBack: scene.stats().clockSetBack - was.clockSetBack,
        };
        return { drawn, undrawn };
      });
      console.log(
        `set back ${edits.drawn.setBack.toFixed(1)} ms by the edit drawn`
      );
      expect(edits.drawn.moving, "the move given").toBeGreaterThan(0);
      expect(edits.drawn.held, "the clock held by an edit drawn").toBe(true);
      // (no further back than the move's own start, not the half second
      // at rest before it)
      expect(edits.drawn.setBack).toBeLessThan(100);
      expect(edits.undrawn.moving, "the move under way").toBeGreaterThan(0);
      expect(edits.undrawn, "an edit not drawn").toEqual({
        moving: edits.undrawn.moving,
        held: false,
        clockHeld: 0,
        setBack: 0,
      });
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // The programs made behind the first frame settle (here, failing) while
  // an edit holds the clock with a piece in flight, and their settling
  // holds the page's thread (300 ms, as precompile or the next frame can):
  // the clock goes on a frame after the first frame in the new look, as
  // for an edit's own hold, so the piece steps on evenly
  test("the rest settling while an edit holds the clock goes on a frame later", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      scene: { programDelay: 1500 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        const place = () =>
          Object.fromEntries(
            scene.snapshot().pieces.map(({ id, x, y, z }) => [id, [x, y, z]])
          );
        const before = place();
        const frames = [];
        let last = scene.stats().frames;
        const record = () => {
          const stats = scene.stats();
          if (stats.frames === last) return stats;
          last = stats.frames;
          frames.push({
            t: performance.now(),
            clock: scene.now(),
            background: stats.background,
            pieces: place(),
          });
          return stats;
        };
        // (slowed to four times its length: still on its way after)
        scene.setTimeScale(0.25);
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e1");
        let onWay = 0;
        while (onWay < 3) {
          await frame();
          const count = frames.length;
          const stats = record();
          if (
            frames.length > count &&
            stats.moving &&
            stats.moveStartedAt >= played
          ) {
            onWay++;
          }
        }
        // (the clock held by the edit, its frames held for its programs)
        const was = scene.stats().heldFrames;
        $store.dispatch("ui/SET_THEME", "bubbletron");
        while (scene.stats().heldFrames === was) {
          await frame();
          record();
        }
        Object.assign(window.__sceneTest, {
          settleStall: 300,
          prepareFails: "background",
        });
        const hooked = performance.now();
        let settledAt = null;
        for (;;) {
          await frame();
          const stats = record();
          if (settledAt === null && !stats.background) {
            settledAt = frames.length - 1;
          }
          if (settledAt !== null && !stats.moving) break;
        }
        Object.assign(window.__sceneTest, {
          settleStall: 0,
          prepareFails: null,
        });
        scene.setTimeScale(1);
        return { before, frames, settledAt, hooked };
      });
      const steps = stepsOf(run).map(({ step }) => step);
      const at = run.settledAt;
      console.log(
        `steps about the settle: ${steps
          .slice(Math.max(0, at - 2), at + 4)
          .map(
            (step, i) =>
              `${step.toFixed(2)} (${Math.round(
                run.frames[Math.max(0, at - 2) + i].t -
                  run.frames[Math.max(0, at - 3) + i].t
              )} ms, the clock ${Math.round(
                (run.frames[Math.max(0, at - 2) + i].clock -
                  run.frames[Math.max(0, at - 3) + i].clock) *
                  1000
              )} ms)`
          )
          .join(", ")} squares`
      );
      console.log(
        `settled ${Math.round(run.frames[at].t - run.hooked)} ms after`
      );
      expect(at, "the rest settled while it moved").not.toBeNull();
      expect(at, "the rest settled while it moved").toBeLessThan(
        steps.length - 2
      );
      // (the first two frames after: no step over 1.5 times its
      // neighbours')
      for (const i of [at, at + 1]) {
        expect(steps[i], `step ${i - at} after the settle`).toBeLessThanOrEqual(
          1.5 * Math.max(steps[i - 1], steps[i + 1])
        );
      }
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A looks slider dragged while the rest are made, a piece in flight: a
  // drawn setting committed every frame, the frames slower than 60 a
  // second (20 ms of the page's own work in each). Each edit holds the
  // clock until a frame is drawn, but the clock keeps pace with the
  // frames: the piece flies on at its speed.
  test("a looks slider dragged while a piece flies does not slow it", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      scene: { programDelay: 1500 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        let busy = true;
        const work = () => {
          if (!busy) return;
          const until = performance.now() + 20;
          while (performance.now() < until);
          requestAnimationFrame(work);
        };
        requestAnimationFrame(work);
        scene.setTimeScale(0.25);
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e1");
        let last = scene.stats().frames;
        let onWay = 0;
        while (onWay < 3) {
          await frame();
          const stats = scene.stats();
          if (stats.frames === last) continue;
          last = stats.frames;
          if (stats.moving && stats.moveStartedAt >= played) onWay++;
        }
        const from = { t: performance.now(), clock: scene.now() };
        const was = scene.stats();
        let to = from;
        for (let i = 0; i < 40; i++) {
          $store.dispatch("ui/SET_UI", [
            "board3DFadeBuriedOpacity",
            i % 2 ? 0.5 : 0.7,
          ]);
          await frame();
          if (!scene.stats().moving) break;
          to = { t: performance.now(), clock: scene.now() };
        }
        const stats = scene.stats();
        busy = false;
        scene.setTimeScale(1);
        return {
          real: (to.t - from.t) / 1000,
          clock: to.clock - from.clock,
          frames: stats.frames - was.frames,
          held: stats.heldFrames - was.heldFrames,
          clockHeld: stats.clockHeld - was.clockHeld,
        };
      });
      const rate = run.clock / (run.real * 0.25);
      console.log(
        `dragged ${Math.round(run.real * 1000)} ms over ${run.frames} frames (${
          run.held
        } held): the clock ran at ${rate.toFixed(2)} of its pace`
      );
      expect(run.frames, "frames drawn while dragged").toBeGreaterThan(10);
      expect(run.held, "frames held (none needed)").toBe(0);
      expect(rate).toBeGreaterThan(0.8);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // Frames slow but steady while the rest are made, a piece in flight (the
  // page's own work in each frame, `work` ms: at 70, about 12 frames a
  // second, as on a weak GPU): no frame is a stall, and the clock keeps its
  // pace, the piece flying at its speed
  for (const work of [0, 20, 70]) {
    test(`frames slow but steady while the rest are made keep the clock's pace: ${work} ms a frame`, async ({
      playwright,
      baseURL,
    }) => {
      const { browser, page } = await enterFresh(playwright, baseURL, {
        ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
        scene: { programDelay: 3000 },
      });
      try {
        expect((await sceneStats(page)).background).toBe(true);
        const run = await page.evaluate(async (work) => {
          const { scene } = window.__vm.BoardScene;
          const { $store } = window.app;
          const frame = () =>
            new Promise((then) => requestAnimationFrame(then));
          let busy = true;
          const spin = () => {
            if (!busy) return;
            const until = performance.now() + work;
            while (performance.now() < until);
            requestAnimationFrame(spin);
          };
          requestAnimationFrame(spin);
          scene.setTimeScale(0.25);
          const played = performance.now();
          await $store.dispatch("game/INSERT_PLY", "e1");
          let last = scene.stats().frames;
          let onWay = 0;
          while (onWay < 3) {
            await frame();
            const stats = scene.stats();
            if (stats.frames === last) continue;
            last = stats.frames;
            if (stats.moving && stats.moveStartedAt >= played) onWay++;
          }
          const from = {
            t: performance.now(),
            clock: scene.now(),
            stats: scene.stats(),
          };
          let to = from;
          for (let i = 0; i < 20; i++) {
            await frame();
            const stats = scene.stats();
            if (!stats.moving) break;
            to = { t: performance.now(), clock: scene.now(), stats };
          }
          busy = false;
          scene.setTimeScale(1);
          return {
            real: (to.t - from.t) / 1000,
            clock: to.clock - from.clock,
            frames: to.stats.frames - from.stats.frames,
            background: to.stats.background,
            setBack: to.stats.clockSetBack - from.stats.clockSetBack,
          };
        }, work);
        const rate = run.clock / (run.real * 0.25);
        console.log(
          `${work} ms a frame: ${run.frames} frames over ${Math.round(
            run.real * 1000
          )} ms, the clock at ${rate.toFixed(
            2
          )} of its pace, set back ${Math.round(run.setBack)} ms`
        );
        expect(run.background, "still made behind it").toBe(true);
        expect(run.frames, "frames drawn").toBeGreaterThan(8);
        expect(rate).toBeGreaterThanOrEqual(0.95);
        expect(appErrors(page)).toEqual([]);
      } finally {
        await browser.close();
      }
    });
  }

  // Frames that slow suddenly while the rest are made (16 ms, then 70 ms
  // of the page's own work in each, as when the background's compiles
  // begin), a piece in flight: the first slow frames are no stall, and the
  // clock keeps its pace across the change
  test("frames slowing suddenly while the rest are made keep the clock's pace", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      scene: { programDelay: 3000 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        let work = 0;
        let busy = true;
        const spin = () => {
          if (!busy) return;
          const until = performance.now() + work;
          while (performance.now() < until);
          requestAnimationFrame(spin);
        };
        requestAnimationFrame(spin);
        scene.setTimeScale(0.25);
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e1");
        let last = scene.stats().frames;
        // (drawn frames only)
        const drawn = async () => {
          for (;;) {
            await frame();
            const stats = scene.stats();
            if (stats.frames === last) continue;
            last = stats.frames;
            return stats;
          }
        };
        let onWay = 0;
        while (onWay < 4) {
          const stats = await drawn();
          if (stats.moving && stats.moveStartedAt >= played) onWay++;
        }
        // (the clock as drawn, and the real time between the frames drawn,
        // each frame's own gap: reading the clock would bound a set-back,
        // and the page's work after a frame is no part of it)
        const stats = scene.stats();
        const from = { clock: stats.clockDrawn, stats };
        const quick = from.stats.frameStep;
        let to = from;
        let real = 0;
        for (let i = 0; i < 10; i++) {
          if (i === 2) work = 70;
          const stats = await drawn();
          if (!stats.moving) break;
          real += stats.frameGaps[stats.frameGaps.length - 1];
          to = { clock: stats.clockDrawn, stats };
        }
        busy = false;
        scene.setTimeScale(1);
        return {
          quick,
          real: real / 1000,
          clock: to.clock - from.clock,
          frames: to.stats.frames - from.stats.frames,
          gaps: to.stats.frameGaps,
          background: to.stats.background,
          setBack: to.stats.clockSetBack - from.stats.clockSetBack,
        };
      });
      const rate = run.clock / (run.real * 0.25);
      console.log(
        `from ${Math.round(run.quick)} ms frames to ${run.gaps
          .map(Math.round)
          .join(", ")} ms: ${run.frames} frames over ${Math.round(
          run.real * 1000
        )} ms, the clock at ${rate.toFixed(
          2
        )} of its pace, set back ${Math.round(run.setBack)} ms`
      );
      expect(run.background, "still made behind it").toBe(true);
      expect(run.frames, "frames drawn").toBeGreaterThan(6);
      expect(rate).toBeGreaterThanOrEqual(0.95);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A stall while the rest are made (the frames stop for 650 ms, as when a
  // browser makes a program on the thread that puts the page on screen), a
  // piece in flight: the picture stood still, and the piece with it, set
  // back by all but a frame of the stall; it steps on from where it was
  // drawn, never jumps
  test("a stall while the rest are made stands what flies still with the picture", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      scene: { programDelay: 3000 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        const place = () =>
          Object.fromEntries(
            scene.snapshot().pieces.map(({ id, x, y, z }) => [id, [x, y, z]])
          );
        const before = place();
        const frames = [];
        let last = scene.stats().frames;
        const record = () => {
          const stats = scene.stats();
          if (stats.frames === last) return stats;
          last = stats.frames;
          frames.push({ t: performance.now(), pieces: place() });
          return stats;
        };
        scene.setTimeScale(0.25);
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e1");
        let onWay = 0;
        while (onWay < 4) {
          await frame();
          const count = frames.length;
          const stats = record();
          if (
            frames.length > count &&
            stats.moving &&
            stats.moveStartedAt >= played
          ) {
            onWay++;
          }
        }
        const was = scene.stats();
        await frame();
        record();
        const stalled = frames.length;
        const until = performance.now() + 650;
        while (performance.now() < until);
        for (;;) {
          await frame();
          const stats = record();
          if (frames.length > stalled + 3 && !stats.moving) break;
        }
        const stats = scene.stats();
        scene.setTimeScale(1);
        return {
          before,
          frames,
          stalled,
          background: stats.background,
          setBack: stats.clockSetBack - was.clockSetBack,
        };
      });
      const steps = stepsOf(run).map(({ step }) => step);
      const at = run.stalled;
      console.log(
        `set back ${Math.round(run.setBack)} ms; steps about the stall: ${steps
          .slice(Math.max(0, at - 2), at + 4)
          .map((step) => step.toFixed(2))
          .join(", ")} squares`
      );
      expect(run.setBack, "set back by all but a frame").toBeGreaterThan(550);
      for (const i of [at, at + 1]) {
        expect(steps[i], `step ${i - at} after`).toBeLessThanOrEqual(
          1.5 * Math.max(steps[i - 1], steps[i + 1])
        );
      }
      expect(moveJumps(run)).toEqual([]);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A stall while the rest are made over a piece's landing: its sound,
  // timed on the audio thread, was heard during the stall, so the clock is
  // set back no further than the landing; the piece is seen landed in the
  // first frame drawn after its sound, or the next
  test("a stall over a landing while the rest are made lands the piece with its sound", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      scene: { programDelay: 3000 },
    });
    try {
      await fakeAudio(page);
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        const place = () =>
          Object.fromEntries(
            scene.snapshot().pieces.map(({ id, x, y, z }) => [id, [x, y, z]])
          );
        const frames = [];
        let last = scene.stats().frames;
        const record = () => {
          const stats = scene.stats();
          if (stats.frames === last) return stats;
          last = stats.frames;
          frames.push({ t: performance.now(), pieces: place() });
          return stats;
        };
        scene.setTimeScale(0.5);
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e1");
        let started = null;
        while (started === null) {
          await frame();
          const stats = record();
          if (stats.moving && stats.moveStartedAt >= played) {
            started = stats.moveStartedAt;
          }
        }
        // (the frames stop from 200 ms before its landing's sound, for
        // 650 ms)
        const { history } = window.app.$sound.player;
        const sound = history[history.length - 1];
        const lands = window.__born + sound.start * 1000;
        let stalledAt = null;
        let stalledBehind = null;
        for (;;) {
          await frame();
          const stats = record();
          if (stalledAt === null && performance.now() >= lands - 200) {
            stalledAt = performance.now();
            const until = stalledAt + 650;
            while (performance.now() < until);
            // (the rest still being made as it ended: catchUp on)
            stalledBehind = scene.stats().background;
          } else if (stalledAt !== null && !stats.moving) {
            break;
          }
        }
        for (let i = 0; i < 2; i++) {
          await frame();
          record();
        }
        scene.setTimeScale(1);
        return {
          frames,
          lands,
          stalledAt,
          stalledBehind,
        };
      });
      const sound = (await lastSound(page)).at;
      const { frames } = run;
      const end = frames[frames.length - 1].pieces;
      const still = (pieces) =>
        Object.keys(end).every((id) =>
          end[id].every((v, i) => Math.abs(v - pieces[id][i]) < 1e-4)
        );
      let landed = frames.length - 1;
      while (landed > 0 && still(frames[landed - 1].pieces)) landed--;
      const heard = frames.findIndex(({ t }) => t >= sound);
      console.log(
        `stalled ${Math.round(
          run.stalledAt - run.lands
        )} ms from its landing; ` +
          `sounds ${Math.round(sound - run.lands)} ms after, seen landed ` +
          `${Math.round(frames[landed].t - sound)} ms after its sound ` +
          `(${landed - heard} frames on from the first after it)`
      );
      expect(run.stalledBehind, "the rest still made through the stall").toBe(
        true
      );
      expect(sound).not.toBeNull();
      expect(sound, "sounded in the stall").toBeGreaterThan(run.stalledAt);
      expect(heard, "a frame after its sound").toBeGreaterThanOrEqual(0);
      expect(landed - heard, "landed within a frame of it").toBeLessThanOrEqual(
        1
      );
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A stall while a move waits for its programs, something else animating:
  // the waiting move's landings are not heard (their sounds wait with it),
  // so they bound no set-back; the clock is set back by all but a frame of
  // the stall
  test("a stall while a move waits sets the clock back past its landings", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2',
      scene: { programDelay: 3000 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        const waited = scene.stats().waitedMoves;
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "b1<");
        // (a frame drawn with the move waiting and the loop running)
        let last = scene.stats().frames;
        let looping = false;
        for (let i = 0; i < 30 && !looping; i++) {
          await frame();
          const stats = scene.stats();
          if (stats.frames === last) continue;
          last = stats.frames;
          looping = stats.moveStartedAt < played && scene.snapshot().looping;
        }
        const was = scene.stats();
        const stalledAt = performance.now();
        const until = stalledAt + 1000;
        while (performance.now() < until);
        const stalledBehind = scene.stats().background;
        for (;;) {
          await frame();
          if (scene.stats().frames > last) break;
        }
        const after = scene.stats();
        for (;;) {
          await frame();
          const stats = scene.stats();
          if (stats.waitedMoves > waited && !stats.moving) break;
        }
        return {
          looping,
          stalledAt,
          stalledBehind,
          setBack: after.clockSetBack - was.clockSetBack,
          startedAt: scene.stats().moveStartedAt,
        };
      });
      console.log(
        `stalled 1000 ms with the move waiting; set back ${Math.round(
          run.setBack
        )} ms; the move started ${Math.round(
          run.startedAt - run.stalledAt
        )} ms after the stall began`
      );
      expect(run.looping, "the loop ran while the move waited").toBe(true);
      expect(run.stalledBehind, "the rest still made through the stall").toBe(
        true
      );
      expect(
        run.startedAt,
        "the move waited through the stall"
      ).toBeGreaterThan(run.stalledAt + 1000);
      expect(run.setBack, "set back by all but a frame").toBeGreaterThan(900);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // Animation Speed changed while an edit holds the clock, a piece in
  // flight: the landing, and its sound, move with the new speed together
  test("a speed changed while an edit holds the clock is its landing's sound's too", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      scene: { programDelay: 1500 },
    });
    try {
      await fakeAudio(page);
      expect((await sceneStats(page)).background).toBe(true);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        const place = () =>
          Object.fromEntries(
            scene.snapshot().pieces.map(({ id, x, y, z }) => [id, [x, y, z]])
          );
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e1");
        let last = scene.stats().frames;
        let onWay = 0;
        while (onWay < 3) {
          await frame();
          const stats = scene.stats();
          if (stats.frames === last) continue;
          last = stats.frames;
          if (stats.moving && stats.moveStartedAt >= played) onWay++;
        }
        const was = scene.stats().heldFrames;
        $store.dispatch("ui/SET_THEME", "bubbletron");
        while (scene.stats().heldFrames === was) await frame();
        const speed = $store.state.ui.animationSpeed;
        $store.dispatch("ui/SET_UI", ["animationSpeed", speed / 2]);
        // Where the piece comes to rest: the first frame it no longer
        // moves in
        let pieces = place();
        let landed = null;
        last = scene.stats().frames;
        while (landed === null) {
          await frame();
          const stats = scene.stats();
          if (stats.frames === last) continue;
          last = stats.frames;
          const now = place();
          const moved = Object.keys(now).some((id) =>
            now[id].some((v, i) => Math.abs(v - pieces[id][i]) > 1e-6)
          );
          if (!moved && !stats.moving) landed = performance.now();
          pieces = now;
        }
        $store.dispatch("ui/SET_UI", ["animationSpeed", speed]);
        return { landed };
      });
      const sound = (await lastSound(page)).at;
      console.log(
        `sounds ${Math.round(sound - run.landed)} ms from the frame it lands in`
      );
      expect(sound).not.toBeNull();
      // (the frame it is first at rest in comes up to a frame after it lands)
      expect(sound - run.landed).toBeLessThan(40);
      expect(run.landed - sound).toBeLessThan(60);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // A landing put off with the clock (an edit's frame held for its
  // programs) when 3D is left, or its context lost: its piece is put down
  // unseen, and the landing is never heard, even one whose sound was still
  // being made (none made ahead, the worker held back)
  for (const how of ["3D left", "the context lost"]) {
    test(`a landing held with the clock is dropped: ${how}`, async ({
      playwright,
      baseURL,
    }) => {
      const { browser, page } = await enterFresh(playwright, baseURL, {
        ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
        scene: { programDelay: 1500 },
      });
      try {
        await fakeAudio(page, { started: true });
        expect((await sceneStats(page)).background).toBe(true);
        await page.evaluate(() => {
          // (nothing made ahead, and nothing made again for a minute; every
          // sound asked of the worker reaching it 3 s late)
          window.app.$sound.player.forget(null, { wait: 60000 });
          const post = Worker.prototype.postMessage;
          window.__held = 0;
          Worker.prototype.postMessage = function (message, transfer) {
            if (message && message.type === "synth") {
              window.__held++;
              setTimeout(() => {
                window.__held--;
                post.call(this, message, transfer);
              }, 3000);
            } else {
              post.call(this, message, transfer);
            }
          };
        });
        const held = await page.evaluate(async () => {
          const { scene } = window.__vm.BoardScene;
          const { $store } = window.app;
          const frame = () =>
            new Promise((then) => requestAnimationFrame(then));
          const played = performance.now();
          await $store.dispatch("game/INSERT_PLY", "e1");
          // (on its way, three frames in, its landing ahead)
          let onWay = 0;
          while (onWay < 3) {
            await frame();
            const stats = scene.stats();
            if (stats.moving && stats.moveStartedAt >= played) onWay++;
          }
          $store.dispatch("ui/SET_THEME", "bubbletron");
          await frame();
          await frame();
          const from = scene.now();
          const until = performance.now() + 30;
          while (performance.now() < until);
          return {
            clock: scene.now() === from,
            moving: scene.stats().moving,
            suspended: (window.__vm.BoardScene.suspendedSounds || []).length,
            making: window.__held,
          };
        });
        // (the clock held, a piece in the air, its landing put off, its
        // sound still being made)
        expect(held.clock, "the clock held").toBe(true);
        expect(held.moving, "moving").toBeGreaterThan(0);
        expect(held.suspended, "landings put off").toBeGreaterThan(0);
        expect(held.making, "sounds still being made").toBeGreaterThan(0);
        const left = await page.evaluate(() => performance.now());
        if (how === "3D left") {
          await choose(page, "2d");
          await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
        } else {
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
        }
        await frames(page, 60);
        // (and after the worker has answered: every sound held back made)
        await expect
          .poll(() => page.evaluate(() => window.__held), { timeout: 10000 })
          .toBe(0);
        await page.evaluate(() =>
          window.app.$sound.player.makeSound("flat", { seed: 1 })
        );
        const heard = await page.evaluate(
          (left) => window.__started.filter(({ at }) => at >= left),
          left
        );
        expect(heard, "landings heard after").toEqual([]);
        expect(appErrors(page)).toEqual([]);
      } finally {
        await browser.close();
      }
    });
  }

  test("a view dragged begins no compile under it", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL);
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const box = await page.locator(".board-space").boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      const begun = await page.evaluate(() => performance.now());
      let rotating = false;
      for (let i = 1; i <= 20; i++) {
        await page.mouse.move(x + i * 6, y + i * 2);
        await frames(page, 5);
        rotating =
          rotating || (await page.evaluate(() => window.__vm.Board.rotating));
      }
      const ended = await page.evaluate(() => performance.now());
      await page.mouse.up();
      // (begun while Board had the view turning: a press not yet a drag
      // turns nothing)
      const under = await page.evaluate(
        ([begun, ended]) =>
          window.__compiles.filter(
            ({ at, look, turning }) =>
              look && turning && at > begun && at < ended
          ).length,
        [begun, ended]
      );
      console.log(
        `dragged ${Math.round(
          ended - begun
        )} ms; compiles begun by the rest under it: ${under}`
      );
      expect(rotating, "the view dragged").toBe(true);
      expect((await sceneStats(page)).background, "the rest still made").toBe(
        true
      );
      expect(under).toBe(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // Back in 3D with the rest still being made, nothing is begun behind the
  // first frame it draws again before that frame is drawn
  test("a return to 3D begins no compile before its first frame", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL);
    try {
      expect((await sceneStats(page)).background).toBe(true);
      await choose(page, "2d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      const left = (await sceneStats(page)).frames;
      const returned = await page.evaluate(() => performance.now());
      await choose(page, "3d");
      await expect
        .poll(async () => (await sceneStats(page)).frames, { timeout: 60000 })
        .toBeGreaterThan(left);
      const back = await sceneStats(page);
      const early = await page.evaluate(
        ([returned, left]) =>
          window.__compiles.filter(
            ({ at, look, frames }) => look && at > returned && frames === left
          ).length,
        [returned, left]
      );
      console.log(
        `back in 3D: ${early} compiles begun behind it before its first frame`
      );
      expect(back.background, "the rest still being made").toBe(true);
      expect(early).toBe(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});

// Whatever a frame leaves out, shown for the first time while its program
// is still being made, is drawn in a frame of its own once that is ready,
// with nothing else asking for one; and the rest are made all the same
test.describe("what a frame leaves out", () => {
  // Polls until a frame has left something out since `before` (stats'),
  // then until one has drawn it: → ms from `at` to that frame
  const leftOutThenDrawn = async (page, before, at, drawn) => {
    await expect
      .poll(async () => (await sceneStats(page)).leftOutFrames, {
        timeout: 60000,
        message: "a frame left it out",
      })
      .toBeGreaterThan(before.leftOutFrames);
    await expect
      .poll(
        () =>
          page.evaluate((drawn) => {
            const stats = window.__vm.BoardScene.scene.stats();
            return stats.leftOut === 0 && new Function("stats", drawn)(stats);
          }, drawn),
        { timeout: 60000, message: "drawn with no input" }
      )
      .toBe(true);
    return (await page.evaluate(() => performance.now())) - at;
  };

  test("a piece changed without animation appears once its program is ready", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "3"]\n\n1. a1 c3 2. b1 b3 3. b1< b3> 4. b1 b2 5. b1< b2> 6. b1 a2',
      scene: { programDelay: 1500 },
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      await page.evaluate(() =>
        window.app.$store.dispatch("ui/SET_UI", ["animateBoard", false])
      );
      const before = await sceneStats(page);
      // (its bottom piece buried past the carry limit: the faded look)
      const at = await page.evaluate(async () => {
        const at = performance.now();
        await window.app.$store.dispatch("game/INSERT_PLY", "b1<");
        return at;
      });
      const ms = await leftOutThenDrawn(
        page,
        before,
        at,
        "return stats.faded > 0"
      );
      console.log(`the faded piece drawn ${Math.round(ms)} ms after the ply`);
      await backgroundDone(page);
      expect((await sceneStats(page)).framePrograms).toBe(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test("suggestions given while the rest are made appear once theirs are", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
      const before = await sceneStats(page);
      const at = await page.evaluate(() => performance.now());
      await seedSuggestions(page, [
        { ptn: "e1", evaluation: 30 },
        { ptn: "Sb5", evaluation: 10 },
      ]);
      const ms = await leftOutThenDrawn(
        page,
        before,
        at,
        "return stats.suggestions.pieces > 0"
      );
      console.log(`the suggestions drawn ${Math.round(ms)} ms after given`);
      await backgroundDone(page);
      expect((await sceneStats(page)).framePrograms).toBe(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});

// A move given while a piece is in flight, its own work (the commit, the
// save, the scene's) holding the page's thread for a while: the clock
// stands still through it, as the picture does, so the piece in flight
// steps on from where it was drawn, never jumps
test.describe("what moves while a move is given", () => {
  test("a piece in flight steps on evenly through the next move's work", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
    });
    try {
      await backgroundDone(page);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        const place = () =>
          Object.fromEntries(
            scene.snapshot().pieces.map(({ id, x, y, z }) => [id, [x, y, z]])
          );
        const before = place();
        const frames = [];
        let last = scene.stats().frames;
        const record = () => {
          const stats = scene.stats();
          if (stats.frames === last) return stats;
          last = stats.frames;
          frames.push({ t: performance.now(), pieces: place() });
          return stats;
        };
        // (the second move's commit holds the page 300 ms, as under load)
        let stall = false;
        const stop = $store.subscribe(({ type }) => {
          if (!stall || !type.startsWith("game/")) return;
          stall = false;
          const until = performance.now() + 300;
          while (performance.now() < until);
        });
        // A flat onto e1, slowed to four times its length; three frames
        // into its flight, a flat onto e6
        scene.setTimeScale(0.25);
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e1");
        let onWay = 0;
        while (onWay < 3) {
          await frame();
          const count = frames.length;
          const stats = record();
          if (
            frames.length > count &&
            stats.moving &&
            stats.moveStartedAt >= played
          ) {
            onWay++;
          }
        }
        const given = frames.length;
        stall = true;
        await $store.dispatch("game/INSERT_PLY", "e6");
        stop();
        for (;;) {
          await frame();
          const stats = record();
          if (frames.length > given + 2 && !stats.moving) break;
        }
        scene.setTimeScale(1);
        return { before, frames, given };
      });
      const steps = stepsOf(run).map(({ step }) => step);
      const at = run.given;
      console.log(
        `steps about the move given: ${steps
          .slice(Math.max(0, at - 2), at + 4)
          .map((step) => step.toFixed(2))
          .join(", ")} squares`
      );
      expect(steps.length, "frames after").toBeGreaterThan(at + 2);
      // (the first two frames after: no step over 1.5 times its
      // neighbours')
      for (const i of [at, at + 1]) {
        expect(steps[i], `step ${i - at} after`).toBeLessThanOrEqual(
          1.5 * Math.max(steps[i - 1], steps[i + 1])
        );
      }
      expect(moveJumps(run)).toEqual([]);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // The same through any action that may give pieces (another game, a game
  // replaced or removed, the PTN edited): with a piece in flight, the clock
  // stands still through the action's work
  for (const [action, payload] of [
    ["SET_CURRENT_PTN", "edited"],
    ["REPLACE_GAME", "edited"],
    ["ADD_GAME", "added"],
  ]) {
    test(`the clock stands still through the work of ${action}`, async ({
      playwright,
      baseURL,
    }) => {
      const { browser, page } = await enterFresh(playwright, baseURL, {
        ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      });
      try {
        await backgroundDone(page);
        const run = await page.evaluate(
          async ([action, payload]) => {
            const { scene } = window.__vm.BoardScene;
            const { $store } = window.app;
            const frame = () =>
              new Promise((then) => requestAnimationFrame(then));
            // (the action's first commit holds the page 300 ms, as under
            // load)
            let stall = false;
            const stop = $store.subscribe(({ type }) => {
              if (!stall || !type.startsWith("game/")) return;
              stall = false;
              const until = performance.now() + 300;
              while (performance.now() < until);
            });
            scene.setTimeScale(0.25);
            const played = performance.now();
            await $store.dispatch("game/INSERT_PLY", "e1");
            let onWay = 0;
            let last = scene.stats().frames;
            while (onWay < 3) {
              await frame();
              const stats = scene.stats();
              if (stats.frames === last) continue;
              last = stats.frames;
              if (stats.moving && stats.moveStartedAt >= played) onWay++;
            }
            const ptn = $store.state.game.list[0].ptn.replace(
              "1. a1",
              `{${payload}} 1. a1`
            );
            const was = scene.stats();
            stall = true;
            const given = {
              SET_CURRENT_PTN: ptn,
              REPLACE_GAME: { index: 0, ptn },
              ADD_GAME: { ptn, name: payload },
            }[action];
            await $store.dispatch(`game/${action}`, given);
            stop();
            await frame();
            await frame();
            scene.setTimeScale(1);
            const stats = scene.stats();
            return {
              stalled: !stall,
              held: stats.clockHeld - was.clockHeld,
            };
          },
          [action, payload]
        );
        console.log(
          `${action}: the clock stood still ${Math.round(run.held)} ms`
        );
        expect(run.stalled, "its commit stalled").toBe(true);
        expect(run.held, "held through its work").toBeGreaterThan(250);
        expect(appErrors(page)).toEqual([]);
      } finally {
        await browser.close();
      }
    });
  }

  // A move given early in a piece's flight, the frames quick again after a
  // loop of slow ones (45 ms of the page's own work in each) that ended:
  // the clock held through its work goes on by a frame as the frames are
  // drawn now, not as they were in the loop before
  test("a move given early in a quick loop after a slow one steps by a frame", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
    });
    try {
      await backgroundDone(page);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        let busy = true;
        const spin = () => {
          if (!busy) return;
          const until = performance.now() + 45;
          while (performance.now() < until);
          requestAnimationFrame(spin);
        };
        requestAnimationFrame(spin);
        await $store.dispatch("game/INSERT_PLY", "e1");
        let slow = 0;
        for (;;) {
          await frame();
          const stats = scene.stats();
          if (!stats.moving) break;
          slow = stats.frameStep;
        }
        busy = false;
        // (the loop ended: no frame asked for over two frames)
        let resting = 0;
        while (resting < 2) {
          await frame();
          const { frameRequested, looping } = scene.snapshot();
          resting = frameRequested || looping ? 0 : resting + 1;
        }
        scene.setTimeScale(0.25);
        const frames = [];
        let last = scene.stats().frames;
        const record = () => {
          const stats = scene.stats();
          if (stats.frames === last) return stats;
          last = stats.frames;
          frames.push({ t: performance.now(), clock: stats.clockDrawn });
          return stats;
        };
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e6");
        let onWay = 0;
        while (onWay < 2) {
          await frame();
          const count = frames.length;
          const stats = record();
          if (
            frames.length > count &&
            stats.moving &&
            stats.moveStartedAt >= played
          ) {
            onWay++;
          }
        }
        const given = frames.length;
        await $store.dispatch("game/INSERT_PLY", "f1");
        while (frames.length < given + 3) {
          await frame();
          record();
        }
        scene.setTimeScale(1);
        return { slow, frames, given };
      });
      const { frames, given } = run;
      const steps = frames.slice(1).map((frame, i) => ({
        clock: (frame.clock - frames[i].clock) / 0.25,
        real: (frame.t - frames[i].t) / 1000,
      }));
      const after = steps.slice(given - 1, given + 2);
      console.log(
        `the slow loop's frames ${Math.round(
          run.slow
        )} ms; steps after the move given: ${after
          .map(
            ({ clock, real }) =>
              `${Math.round(clock * 1000)} ms in ${Math.round(real * 1000)} ms`
          )
          .join(", ")}`
      );
      expect(run.slow, "the slow loop's pace").toBeGreaterThan(35);
      after.forEach(({ clock, real }, i) =>
        expect(clock, `step ${i} after`).toBeLessThanOrEqual(
          2 * Math.max(1 / 60, real)
        )
      );
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // Frames that speed up in a loop (70 ms of the page's own work in each,
  // then none), a piece in flight, and a move given in the first quick
  // frame: its hold steps by the quick frame, not by the slow frames' pace
  test("a move given as the frames speed up steps by the quick frame", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
    });
    try {
      await backgroundDone(page);
      const run = await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        const { $store } = window.app;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        let work = 70;
        let busy = true;
        const spin = () => {
          if (!busy) return;
          const until = performance.now() + work;
          while (performance.now() < until);
          requestAnimationFrame(spin);
        };
        requestAnimationFrame(spin);
        scene.setTimeScale(0.25);
        const frames = [];
        let last = scene.stats().frames;
        const record = () => {
          const stats = scene.stats();
          if (stats.frames === last) return null;
          last = stats.frames;
          frames.push({ t: performance.now(), clock: stats.clockDrawn });
          return stats;
        };
        const played = performance.now();
        await $store.dispatch("game/INSERT_PLY", "e1");
        // (slow frames on its way, the pace known)
        let slow = 0;
        while (slow < 5) {
          await frame();
          const stats = record();
          if (stats && stats.moving && stats.moveStartedAt >= played) slow++;
        }
        work = 0;
        // (the first quick frame drawn)
        let pace = null;
        for (;;) {
          await frame();
          const stats = record();
          if (!stats) continue;
          const gaps = stats.frameGaps;
          if (gaps[gaps.length - 1] < 40) {
            pace = stats.frameStep;
            break;
          }
        }
        busy = false;
        const given = frames.length;
        await $store.dispatch("game/INSERT_PLY", "e6");
        while (frames.length < given + 3) {
          await frame();
          record();
        }
        scene.setTimeScale(1);
        return { pace, frames, given };
      });
      const { frames, given } = run;
      const steps = frames.slice(1).map((frame, i) => ({
        clock: (frame.clock - frames[i].clock) / 0.25,
        real: (frame.t - frames[i].t) / 1000,
      }));
      const after = steps.slice(given - 1, given + 2);
      console.log(
        `a held step as the frames sped up ${Math.round(
          run.pace
        )} ms; steps after the move given: ${after
          .map(
            ({ clock, real }) =>
              `${Math.round(clock * 1000)} ms in ${Math.round(real * 1000)} ms`
          )
          .join(", ")}`
      );
      after.forEach(({ clock, real }, i) =>
        expect(clock, `step ${i} after`).toBeLessThanOrEqual(
          2 * Math.max(1 / 60, real)
        )
      );
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});

// Behind the first frame, the background stops when 3D is left and goes on
// when it is shown again; failing or losing the context while it runs, 3D
// still shows; and nothing is compiled on the page's thread after the first
// frame
test.describe("behind the first frame", () => {
  test("leaving 3D stops it, coming back goes on", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL);
    try {
      expect((await sceneStats(page)).background).toBe(true);
      await choose(page, "2d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      const left = await page.evaluate(() => ({
        compiles: window.__compiles.length,
        polls: window.__polls.length,
      }));
      await frames(page, 120);
      const later = await page.evaluate(() => ({
        compiles: window.__compiles.length,
        polls: window.__polls.length,
      }));
      console.log(
        `in 2D for 120 frames: ${later.compiles - left.compiles} compiles, ${
          later.polls - left.polls
        } timers or frames asked for`
      );
      expect(later).toEqual(left);
      expect((await sceneStats(page)).background).toBe(true);
      await choose(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
      await backgroundDone(page);
      const done = await sceneStats(page);
      expect(done.framePrograms).toBe(0);
      expect(done.precompiled).toBe(0);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test("a failure making the rest: 3D still shows, and moves are drawn", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
      scene: { prepareFails: "background" },
    });
    try {
      await backgroundDone(page);
      await expect(indication(page)).toHaveCount(0);
      await expect(showing(page)).toHaveCount(1);
      const move = await followMove(page, "e1");
      expect(move.frames.length).toBeGreaterThan(1);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test("a failure making the first frame's: 3D shows all the same", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      scene: { prepareFails: "first" },
    });
    try {
      await expect(indication(page)).toHaveCount(0, { timeout: 10000 });
      expect((await sceneStats(page)).background).toBe(false);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test("a context lost while it runs: 3D shows again, nothing left waiting", async ({
    playwright,
    baseURL,
  }) => {
    const { browser, page } = await enterFresh(playwright, baseURL, {
      ptn: '[Size "6"]\n\n1. a1 f6 2. c3 c4',
    });
    try {
      expect((await sceneStats(page)).background).toBe(true);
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
      expect((await sceneStats(page)).background).toBe(false);
      await page.evaluate(() => window.__lose.restoreContext());
      await expect(showing(page)).toHaveCount(1, { timeout: 120000 });
      await expect(indication(page)).toHaveCount(0, { timeout: 10000 });
      const move = await followMove(page, "e1");
      expect(move.frames.length).toBeGreaterThan(1);
      expect(appErrors(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  // (at each tier on the default theme, and on a see-through, textured
  // one: bubbletron's glass, with its places drawn in a pass of their own)
  for (const [tier, theme] of [
    ["low", null],
    ["medium", null],
    ["high", null],
    ["medium", "bubbletron"],
  ]) {
    const named = theme ? `${tier}, ${theme}` : tier;
    test(`nothing compiled on the page's thread after the first frame: ${named}`, async ({
      playwright,
      baseURL,
    }) => {
      const { browser, page } = await enterFresh(playwright, baseURL, {
        quality: tier,
        theme,
      });
      try {
        await expect
          .poll(async () => (await sceneStats(page)).frames)
          .toBeGreaterThan(0);
        const first = await page.evaluate(() => performance.now());
        await backgroundDone(page);
        await frames(page, 2);
        const seen = await page.evaluate(
          (first) => ({
            behind: window.__compiles.filter(
              ({ at, behind }) => at > first && behind
            ).length,
            here: window.__compiles.filter(
              ({ at, behind }) => at > first && !behind
            ).length,
          }),
          first
        );
        const done = await sceneStats(page);
        console.log(
          `${named}: after the first frame, ${seen.behind} shaders compiled behind it, ${seen.here} on the page's thread; precompile made ${done.precompiled} programs`
        );
        expect(seen.here).toBe(0);
        expect(done.precompiled).toBe(0);
        expect(done.framePrograms).toBe(0);
        expect(appErrors(page)).toEqual([]);
      } finally {
        await browser.close();
      }
    });
  }
});

// Whatever ends the last animation reaches onSettled (BoardScene's: the
// turn over, the coordinates given again, a tier change waiting for rest
// let go), a frame held (not drawn, as one whose programs are not ready)
// as it ends too
test("the last animation's end is heard in a held frame", async ({
  page: shared,
}) => {
  test.skip(!(await hasWebGL(shared)), "no WebGL");
  const page = await heldPage(shared.context(), { scene: CHEAP_SCENE });
  try {
    await chooseNoted(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
    await find(page, "BoardScene");
    const state = () =>
      page.evaluate(() => {
        const vm = window.__vm.BoardScene;
        const stats = vm.scene.stats();
        return {
          animating: stats.animating,
          turning: vm.turning,
          isTurning: vm.isTurning(),
          turnSettled: vm.turnSettled,
          heldFrames: stats.heldFrames,
        };
      });
    for (const [what, act] of [
      ["a turn", (store) => store.dispatch("ui/ROTATE_RIGHT")],
      ["a move", (store) => store.dispatch("game/INSERT_PLY", "a1")],
    ]) {
      await expect.poll(async () => (await state()).animating).toBe(false);
      const held = (await state()).heldFrames;
      // Its frames held from just after it starts, till after it ends
      await page.evaluate(
        (act) =>
          new Promise((resolve) => {
            new Function("store", `return (${act})(store)`)(window.app.$store);
            requestAnimationFrame(() => {
              window.__sceneTest.holdFrames = true;
              resolve();
            });
          }),
        act.toString()
      );
      await expect
        .poll(async () => (await state()).animating, { message: what })
        .toBe(false);
      const ended = await state();
      await page.evaluate(() => (window.__sceneTest.holdFrames = false));
      expect(ended.heldFrames, `${what}: frames held`).toBeGreaterThan(held);
      expect(ended, what).toMatchObject({
        turning: false,
        isTurning: false,
        turnSettled: true,
      });
    }
    expect(appErrors(page)).toEqual([]);
  } finally {
    await page.evaluate(() => (window.__sceneTest.holdFrames = false));
    await page.close();
  }
});

// What a scene shows for the first time after its first frame: every
// program it needs was made before it (precompile, and the programs made
// behind the first frame), so none is made in a frame. In a browser of its
// own at each tier: the scene's counts are its own from its first frame.
test.describe("what is first shown later", () => {
  const dispatch = (page, action, payload) =>
    page.evaluate(
      ([action, payload]) => window.app.$store.dispatch(action, payload),
      [action, payload]
    );
  const set = (page, key, value) => dispatch(page, "ui/SET_UI", [key, value]);
  // Nothing moving, nothing made behind, two polls with no new frame
  const rested = async (page) => {
    let last = -1;
    let still = 0;
    await expect
      .poll(
        async () => {
          const { frames, background, moving } = await sceneStats(page);
          still = frames === last && !background && !moving ? still + 1 : 0;
          last = frames;
          return still >= 2;
        },
        { timeout: 120000, intervals: [300] }
      )
      .toBe(true);
  };
  const STEPS = [
    [
      "a piece selected",
      async (page) => {
        await dispatch(page, "game/SELECT_SQUARE", { square: "c3" });
        await rested(page);
        await dispatch(page, "game/CANCEL_MOVE");
      },
    ],
    [
      "a ply, its piece highlighted",
      async (page) => {
        await set(page, "highlightPieces", true);
        await dispatch(page, "game/INSERT_PLY", "a1");
      },
    ],
    ["a ply", (page) => dispatch(page, "game/INSERT_PLY", "b1")],
    ["a stack made", (page) => dispatch(page, "game/INSERT_PLY", "a1>")],
    ["a wall", (page) => dispatch(page, "game/INSERT_PLY", "Sb2")],
    ["a capstone", (page) => dispatch(page, "game/INSERT_PLY", "Cc2")],
    ["stack counts", (page) => set(page, "stackCounts", true)],
    ["roads", (page) => set(page, "showRoads", true)],
    ["no axis labels", (page) => set(page, "axisLabels", false)],
    ["axis labels", (page) => set(page, "axisLabels", true)],
    ["large axis labels", (page) => set(page, "axisLabelsSmall", false)],
    ["small axis labels", (page) => set(page, "axisLabelsSmall", true)],
    // (shown a second time: the planes of the first showing are gone, and
    // their program must not have gone with them)
    ["large axis labels again", (page) => set(page, "axisLabelsSmall", false)],
    ["small axis labels again", (page) => set(page, "axisLabelsSmall", true)],
    ["no squares highlighted", (page) => set(page, "highlightSquares", false)],
    ["squares highlighted", (page) => set(page, "highlightSquares", true)],
    ["no unplayed pieces", (page) => set(page, "unplayedPieces", false)],
    ["unplayed pieces", (page) => set(page, "unplayedPieces", true)],
    ["no turn indicator", (page) => set(page, "turnIndicator", false)],
    ["turn indicator", (page) => set(page, "turnIndicator", true)],
    ["no flat counts", (page) => set(page, "flatCounts", false)],
    ["flat counts", (page) => set(page, "flatCounts", true)],
    ["no move number", (page) => set(page, "moveNumber", false)],
    ["move number", (page) => set(page, "moveNumber", true)],
    [
      "suggestions",
      (page) =>
        seedSuggestions(page, [
          { ptn: "e1", evaluation: 30 },
          { ptn: "Sb5", evaluation: 10 },
          { ptn: "b1>", evaluation: 5 },
        ]),
    ],
    ["a step back", (page) => dispatch(page, "game/PREV", { times: 1 })],
    ["a step forward", (page) => dispatch(page, "game/NEXT", { times: 1 })],
    [
      "tall stacks and a road",
      (page) =>
        dispatch(page, "game/ADD_GAME", {
          ptn: '[Size "6"]\n[TPS "x6/x6/2,x5/1212121212,x2,2C,x2/1,1,1,1,1,x/x6 1 20"]\n\n20. f2',
          name: "tall",
        }),
    ],
    ["buried pieces small", (page) => set(page, "board3DBuried", "mini")],
    ["buried pieces faded", (page) => set(page, "board3DBuried", "fade")],
    [
      "a tall stack selected",
      async (page) => {
        await dispatch(page, "game/PREV", { times: 1 });
        await rested(page);
        await dispatch(page, "game/SELECT_SQUARE", { square: "a3" });
        await rested(page);
        await dispatch(page, "game/CANCEL_MOVE");
      },
    ],
    ["orthographic", (page) => set(page, "perspective", 0)],
    ["a see-through theme", (page) => dispatch(page, "ui/SET_THEME", "aether")],
    [
      "its first theme again",
      (page) => dispatch(page, "ui/SET_THEME", "classic"),
    ],
    [
      "glass materials",
      (page) =>
        page.evaluate(async () => {
          const { state, getters, dispatch } = window.app.$store;
          const theme = JSON.parse(
            JSON.stringify(getters["ui/theme"](state.ui.themeID))
          );
          await dispatch("ui/SET_THEME", {
            ...theme,
            id: "first-use-test",
            name: "First use test",
            isBuiltIn: false,
            colors: {
              ...theme.colors,
              player1flat: "#cfd8dc4d",
              player2special: "#455a644d",
            },
          });
        }),
    ],
    [
      "the context lost and restored",
      async (page) => {
        const lose = await page.evaluate(() => {
          const gl = window.__vm.BoardScene.$el.getContext("webgl2");
          window.__lose = gl.getExtension("WEBGL_lose_context");
          if (window.__lose) window.__lose.loseContext();
          return Boolean(window.__lose);
        });
        expect(lose, "WEBGL_lose_context is there to lose it with").toBe(true);
        await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
        await page.evaluate(() => window.__lose.restoreContext());
        await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
      },
    ],
  ];
  // Entered with a piece on the board and the settings as they come; or
  // with nothing on it and everything that can be off, off, each then
  // turned on in turn
  const POSITION = '[Size "6"]\n[TPS "x6/x6/x6/x2,1,x3/x6/x6 1 2"]';
  const OFF = [
    "axisLabels",
    "highlightSquares",
    "unplayedPieces",
    "turnIndicator",
    "flatCounts",
    "moveNumber",
    "showEval",
  ];
  const ENTRIES = {
    "a piece on the board": { ptn: POSITION, first: [] },
    "a bare board": {
      ptn: '[Size "6"]',
      ui: Object.fromEntries(OFF.map((key) => [key, false])),
      first: [
        ...OFF.map((key) => [`${key} on`, (page) => set(page, key, true)]),
        [
          "a position",
          (page) =>
            dispatch(page, "game/ADD_GAME", { ptn: POSITION, name: "one" }),
        ],
      ],
    },
  };
  for (const tier of ["low", "medium", "high"]) {
    for (const [entry, { ptn, ui, first }] of Object.entries(ENTRIES)) {
      test(`no program is made in a frame: ${tier}, ${entry}`, async ({
        playwright,
        baseURL,
      }) => {
        const { browser, page } = await enterFresh(playwright, baseURL, {
          quality: tier,
          ptn,
          ui,
        });
        try {
          await backgroundDone(page);
          const made = [];
          let links = await page.evaluate(() => window.__programs.links.length);
          const note = async (step) => {
            await rested(page);
            const stats = await sceneStats(page);
            const fresh = await page.evaluate((from) => {
              const all = window.__programs.links;
              return all.slice(from).map(({ shaders }) => {
                const fragment = shaders.find((shader) => !shader.vertex) || {
                  source: "",
                };
                return fragment.source
                  .split("\n")
                  .filter((line) =>
                    /^#define (SHADER_TYPE|USE_MAP|USE_COLOR|FLIP_SIDED|USE_SHADOWMAP|GLASS)/.test(
                      line
                    )
                  )
                  .map((line) => line.slice(8))
                  .join(" ");
              });
            }, links);
            links += fresh.length;
            made.push(
              `${step}: ${stats.framePrograms} in a frame, ${
                stats.movingPrograms
              } moving${
                fresh.length ? ` (linked: ${fresh.join("; ")})` : ""
              } [${[
                "counts",
                "marks",
                "highlights",
                "roads",
                "outlines",
                "contacts",
                "labels",
                "pieces",
                "calls",
              ]
                .map((key) => `${key} ${stats[key]}`)
                .join(", ")}, suggestions ${JSON.stringify(stats.suggestions)}]`
            );
          };
          await note("entered");
          for (const [name, step] of [...first, ...STEPS]) {
            await step(page);
            await note(name);
          }
          expect(
            made.filter((step) => !/: 0 in a frame, 0 moving/.test(step)),
            made.join("\n")
          ).toEqual([]);
          expect(appErrors(page)).toEqual([]);
        } finally {
          await browser.close();
        }
      });
    }
  }
});
