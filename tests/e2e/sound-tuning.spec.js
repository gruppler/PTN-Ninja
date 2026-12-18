// @ts-check
// The developer's panel for tuning piece sounds by ear: on only with
// ?tunesound (or localStorage.tunesound), its saved values used only then.
const { test, expect } = require("@playwright/test");
const { loadPTN } = require("./helpers");

if (process.env.WEBGL_ARGS) {
  test.use({
    launchOptions: async ({ launchOptions }, use) =>
      use({
        ...launchOptions,
        args: [
          ...(launchOptions.args || []),
          ...process.env.WEBGL_ARGS.split(" "),
        ],
      }),
  });
}

// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 180000 });

// One sound per material at seed 3, as [samples]:[FNV-1a of their bits],
// recorded at c601022d, before the panel
const BASE = {
  "flat none": "4925:52860ce0",
  "cap stone": "6016:8d519f5e",
  "wallStack wood": "3449:6793037c",
  // (its slap 110 ms after its knock since, not 55: FLATTEN_TIME)
  "smash metal": "10341:b843b625",
  "flatStack glass": "4572:43cabd12",
};

const hashes = (page) =>
  page.evaluate((keys) => {
    const hash = (x) => {
      const u = new Uint32Array(x.buffer, x.byteOffset, x.length);
      let h = 0x811c9dc5;
      for (const v of u) h = Math.imul(h ^ v, 0x01000193) >>> 0;
      return `${x.length}:${h.toString(16)}`;
    };
    const out = {};
    keys.forEach((key) => {
      const [name, material] = key.split(" ");
      out[key] = hash(
        window.app.$sound.clack.synth(name, { seed: 3, material })
      );
    });
    return out;
  }, Object.keys(BASE));

const open = async (page, path = "/") => {
  await page.goto(path, { timeout: 120000 });
  await page.waitForFunction(
    () => window.app && window.app.$store && window.app.$game,
    null,
    { timeout: 120000 }
  );
};

const panel = (page) => page.locator(".sound-tuning");
const field = (page, name) =>
  panel(page).locator(`input[type=number][name="${name}"]`);
const setField = async (page, name, value) => {
  await field(page, name).fill(String(value));
  await field(page, name).press("Tab");
};
const chunks = (page) =>
  page.evaluate(
    () =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => /tunesound/.test(entry.name)).length
  );

test("without the flag there is no panel and every sound is as it was", async ({
  page,
}) => {
  // Saved values are ignored while the panel is off
  await page.addInitScript(() =>
    localStorage.setItem(
      "tunesound-values",
      JSON.stringify({ materials: { none: { pitch: 2 } }, master: {} })
    )
  );
  await open(page);
  await expect(page.locator(".board-space")).toHaveCount(1);
  await page.waitForTimeout(1500);
  await expect(panel(page)).toHaveCount(0);
  expect(await chunks(page)).toBe(0);
  expect(await hashes(page)).toEqual(BASE);
});

test("with ?tunesound the panel shows on the 2D board and in 3D", async ({
  page,
}) => {
  await open(page, "/?tunesound");
  await expect(panel(page)).toBeVisible({ timeout: 60000 });
  expect(await chunks(page)).toBeGreaterThan(0);
  // Untouched, it changes nothing
  expect(await hashes(page)).toEqual(BASE);
  if (
    !(await page.evaluate(() =>
      Boolean(document.createElement("canvas").getContext("webgl2"))
    ))
  ) {
    return;
  }
  await page.evaluate(() => {
    const r = window.app.$settingsRegistry;
    return r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), "3d");
  });
  await expect(page.locator(".board-space.board-scene")).toHaveCount(1, {
    timeout: 60000,
  });
  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toHaveCount(1);
});

// Makes the player's context a fake that keeps what it is given to play
const captureSamples = (page) =>
  page.evaluate(() => {
    window.__played = [];
    window.app.$sound.player.setContextFactory(() => ({
      state: "running",
      currentTime: 0,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createBuffer: () => ({
        copyToChannel: (samples) => window.__played.push(Array.from(samples)),
      }),
      createGain: () => ({ gain: {}, connect() {} }),
      createBufferSource: () => ({ connect() {}, start() {} }),
    }));
  });

// How often the last sound played crosses zero, per sample
const lastCrossings = (page) =>
  page.evaluate(() => {
    const x = window.__played[window.__played.length - 1];
    let n = 0;
    for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 !== x[i] < 0) n++;
    return n / x.length;
  });

const land = async (page, ply) => {
  const before = await page.evaluate(() => window.__played.length);
  await page.evaluate(
    (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
    ply
  );
  await expect
    .poll(() => page.evaluate(() => window.__played.length))
    .toBe(before + 1);
};

test("a material's numbers change its landings and nothing else's; the masters change all; reset restores them", async ({
  page,
}) => {
  await open(page, "/?tunesound");
  await expect(panel(page)).toBeVisible({ timeout: 60000 });
  await captureSamples(page);
  await loadPTN(page, '[Size "5"]');
  await page.evaluate(async () => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["sound", "moves"]);
    await dispatch("ui/SET_UI", ["soundVolume", 80]);
  });

  // The 2D board's pieces sound "none"
  await land(page, "a1");
  const before = await lastCrossings(page);

  await panel(page).locator('select[name="material"]').selectOption("none");
  await setField(page, "pitch", 2);
  await expect(panel(page).locator(".changed")).toHaveCount(1);
  // The sounds made ahead for "none" are dropped; stone's are kept
  expect(
    await page.evaluate(() => window.app.$sound.player.ready("flat", "none"))
  ).toBe(0);
  await land(page, "e5");
  expect(await lastCrossings(page)).toBeGreaterThan(before * 1.5);

  const tuned = await hashes(page);
  expect(tuned["flat none"]).not.toBe(BASE["flat none"]);
  const { "flat none": _none, ...others } = tuned;
  const { "flat none": _base, ...baseOthers } = BASE;
  expect(others).toEqual(baseOthers);

  // A row's reset puts it back
  await panel(page)
    .locator('.sound-tuning-row[data-key="pitch"] .reset')
    .click();
  expect(await hashes(page)).toEqual(BASE);

  // The master pitch changes every material
  await setField(page, "masterPitch", 1.2);
  const mastered = await hashes(page);
  Object.keys(BASE).forEach((key) =>
    expect(mastered[key], key).not.toBe(BASE[key])
  );

  // Reset all restores every sound bit for bit
  await setField(page, "pitch", 0.7);
  await panel(page).locator(".reset-all").click();
  expect(await hashes(page)).toEqual(BASE);
  await expect(panel(page).locator(".changed")).toHaveCount(0);
});

test("'use for every piece' makes every landing sound the chosen material", async ({
  page,
}) => {
  await open(page, "/?tunesound");
  await expect(panel(page)).toBeVisible({ timeout: 60000 });
  await captureSamples(page);
  await loadPTN(page, '[Size "5"]');
  await page.evaluate(async () => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["sound", "moves"]);
    await dispatch("ui/SET_UI", ["soundVolume", 80]);
    window.app.$sound.player.history.length = 0;
  });
  await panel(page).locator('select[name="material"]').selectOption("wood");
  await panel(page).locator('input[name="forAll"]').check();
  await land(page, "a1");
  await panel(page).locator('input[name="forAll"]').uncheck();
  await land(page, "e5");
  expect(
    await page.evaluate(() =>
      window.app.$sound.player.history.map((request) => request.material)
    )
  ).toEqual(["wood", "none"]);
});

test("the values survive a reload, and Copy gives them as clack.js's MATERIALS", async ({
  page,
}) => {
  await open(page, "/?tunesound");
  await expect(panel(page)).toBeVisible({ timeout: 60000 });
  await panel(page).locator('select[name="material"]').selectOption("wood");
  await setField(page, "tilt", 1.5);
  await setField(page, "level", -2);
  await setField(page, "masterPitch", 1.1);
  const tuned = await hashes(page);
  expect(tuned["wallStack wood"]).not.toBe(BASE["wallStack wood"]);

  await page.reload();
  await page.waitForFunction(
    () => window.app && window.app.$store && window.app.$game,
    null,
    { timeout: 120000 }
  );
  await expect(panel(page)).toBeVisible({ timeout: 60000 });
  await panel(page).locator('select[name="material"]').selectOption("wood");
  await expect(field(page, "tilt")).toHaveValue("1.5");
  await expect(field(page, "level")).toHaveValue("-2");
  await expect(field(page, "masterPitch")).toHaveValue("1.1");
  expect(await hashes(page)).toEqual(tuned);

  await panel(page).locator(".copy").click();
  const text = await panel(page).locator("textarea.copied-text").inputValue();
  expect(text).toMatch(/master/i);
  const literal = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  // eslint-disable-next-line no-new-func
  const copied = new Function(`return ${literal}`)();
  const materials = await page.evaluate(
    () => window.app.$sound.clack.MATERIALS
  );
  expect(Object.keys(copied)).toEqual(Object.keys(materials));
  Object.keys(materials).forEach((name) => {
    const m = materials[name];
    expect(copied[name].pitch, name).toBeCloseTo(m.pitch * 1.1, 4);
    expect(copied[name].length, name).toBe(m.length);
    expect(copied[name].contact, name).toBe(m.contact);
  });
  expect(copied.wood.tilt).toBe(1.5);
  expect(copied.wood.level).toBe(-2);
  expect(copied.stone.tilt).toBe(0);
  expect(copied.stone.level).toBeUndefined();
  expect(copied.none.level).toBe(-4);
});

test("auditions are made in the worker, with the panel's numbers", async ({
  page,
}) => {
  await open(page, "/?tunesound");
  await expect(panel(page)).toBeVisible({ timeout: 60000 });
  await captureSamples(page);
  await panel(page).locator('select[name="material"]').selectOption("wood");
  await setField(page, "pitch", 1.3);
  await panel(page).locator('input[name="sameSeed"]').check();
  const before = await page.evaluate(() => ({
    ...window.app.$sound.player.made,
  }));

  // Each sound played, by its bits, and the same sounds made here
  const played = () =>
    page.evaluate(() => {
      const hash = (x) => {
        const u = new Uint32Array(Float32Array.from(x).buffer);
        let h = 0x811c9dc5;
        for (const v of u) h = Math.imul(h ^ v, 0x01000193) >>> 0;
        return `${x.length}:${h.toString(16)}`;
      };
      return window.__played.map(hash);
    });
  const madeHere = (list) =>
    page.evaluate((list) => {
      const { clack } = window.app.$sound;
      const hash = (x) => {
        const u = new Uint32Array(x.buffer, x.byteOffset, x.length);
        let h = 0x811c9dc5;
        for (const v of u) h = Math.imul(h ^ v, 0x01000193) >>> 0;
        return `${x.length}:${h.toString(16)}`;
      };
      return list.map(([name, numbers]) =>
        hash(
          clack.synth(name, {
            seed: 1,
            material: "wood",
            numbers: numbers ? clack.MATERIALS.wood : undefined,
          })
        )
      );
    }, list);

  await panel(page).locator('button[data-sound="cap"]').click();
  await expect.poll(played).toEqual(await madeHere([["cap"]]));
  // A/B: the code's numbers, then the panel's
  await panel(page).locator(".compare").click();
  await expect
    .poll(played)
    .toEqual(await madeHere([["cap"], ["cap", true], ["cap"]]));

  const after = await page.evaluate(() => ({
    ...window.app.$sound.player.made,
  }));
  // (sounds made ahead in the meantime count too)
  expect(after.worker - before.worker).toBeGreaterThanOrEqual(3);
  expect(after.here).toBe(before.here);
});
