// @ts-check
// The first entry to 3D (BoardScene.vue, scene3d/tiers.js): what is
// compiled before its first frame, in a fresh browser with the shader
// caches defeated
const { test, expect } = require("@playwright/test");
const { useWebGLArgs, choose } = require("./scene-helpers");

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
const BARS = {
  low: { programs: 33, length: 593000, reads: 126 },
  medium: { programs: 38, length: 954000, reads: 204 },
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
