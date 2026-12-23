// @ts-check
// A landing's sound depends on the piece and on what it lands on: the
// synth's numbers (sound/voicing.json), what lies under each landing, and
// how the pair reaches the player and its worker.
const { test, expect, loadPTN } = require("./helpers");

const NAMES = [
  "flat",
  "flatStack",
  "cap",
  "capStack",
  "wall",
  "wallStack",
  "slap",
  "smash",
];
const MATERIALS = ["stone", "wood", "metal", "glass", "none"];

// [samples]:[FNV-1a of their bits] of a synthesized sound
const hashOf = (page, name, options) =>
  page.evaluate(
    ([name, options]) => {
      const x = window.app.$sound.clack.synth(name, options);
      const u = new Uint32Array(x.buffer, x.byteOffset, x.length);
      let h = 0x811c9dc5;
      for (const v of u) h = Math.imul(h ^ v, 0x01000193) >>> 0;
      return `${x.length}:${h.toString(16)}`;
    },
    [name, options]
  );

// Every sound in every material at seed 3, as it was before voicing.json
const BASELINE = require("./sound-baseline");

test("every sound in every material is as it was", async ({ page }) => {
  expect(
    await page.evaluate(() => Object.keys(window.app.$sound.clack.SOUNDS))
  ).toEqual(NAMES);
  const now = {};
  for (const name of NAMES) {
    for (const material of MATERIALS) {
      now[`${name} ${material}`] = await hashOf(page, name, {
        seed: 3,
        material,
      });
    }
  }
  if (process.env.RECORD) console.log(JSON.stringify(now, null, 2));
  expect(now).toEqual(BASELINE);
});

// The sounds measured on a board (an oak table), and on another piece
const ON = {
  flat: "wood",
  cap: "wood",
  wall: "wood",
  flatStack: "stone",
  capStack: "stone",
  wallStack: "stone",
  slap: "stone",
};

// The hash of a sound made while `change` (a function's source, given a
// clone of the voicing to alter) is in force
const hashWith = (page, change, name, options) =>
  page.evaluate(
    ([change, name, options]) => {
      const { clack } = window.app.$sound;
      const voicing = JSON.parse(JSON.stringify(clack.VOICING));
      new Function("voicing", change)(voicing);
      clack.tuneVoicing(voicing);
      try {
        const x = clack.synth(name, options);
        const u = new Uint32Array(x.buffer, x.byteOffset, x.length);
        let h = 0x811c9dc5;
        for (const v of u) h = Math.imul(h ^ v, 0x01000193) >>> 0;
        return `${x.length}:${h.toString(16)}`;
      } finally {
        clack.tuneVoicing(null);
      }
    },
    [change, name, options]
  );

test("a surface the sound was measured on changes nothing", async ({
  page,
}) => {
  for (const name of Object.keys(ON)) {
    for (const material of MATERIALS) {
      expect(
        await hashOf(page, name, { seed: 3, material, surface: ON[name] }),
        `${name} in ${material} on ${ON[name]}`
      ).toBe(BASELINE[`${name} ${material}`]);
    }
  }
});

test("another surface changes the sound", async ({ page }) => {
  const glass = await hashOf(page, "flat", {
    seed: 3,
    material: "stone",
    surface: "glass",
  });
  const metal = await hashOf(page, "flat", {
    seed: 3,
    material: "stone",
    surface: "metal",
  });
  expect(glass).not.toBe(BASELINE["flat stone"]);
  expect(metal).not.toBe(BASELINE["flat stone"]);
  expect(glass).not.toBe(metal);
});

test("a surface the synth does not know is as none given", async ({ page }) => {
  for (const surface of ["marble", undefined, null, ""]) {
    expect(
      await hashOf(page, "flat", { seed: 3, material: "stone", surface }),
      String(surface)
    ).toBe(BASELINE["flat stone"]);
  }
  expect(
    await hashOf(page, "smash", {
      seed: 3,
      material: "metal",
      surface: "marble",
      beneath: "marble",
    })
  ).toBe(BASELINE["smash metal"]);
});

test("the numbers two materials make", async ({ page }) => {
  const { materials, flat, cap, none } = await page.evaluate(() => {
    const { VOICING, voiceOf } = window.app.$sound.clack;
    return {
      materials: VOICING.materials,
      flat: voiceOf("flat", "stone", "glass").numbers,
      cap: voiceOf("cap", "wood", "glass").numbers,
      none: voiceOf("flat", "none", "stone").numbers,
    };
  });
  // The piece's own, with glass's in place of the oak both were measured on
  const { glass, wood } = materials;
  for (const [numbers, { piece }] of [
    [flat, materials.stone],
    [cap, materials.wood],
  ]) {
    for (const key of ["pitch", "length", "contact"]) {
      expect(numbers[key]).toBeCloseTo(
        (piece[key] * glass.surface[key]) / wood.surface[key],
        10
      );
    }
    expect(numbers.tilt).toBeCloseTo(
      piece.tilt + glass.surface.tilt - wood.surface.tilt,
      10
    );
    expect(numbers.level).toBeCloseTo(0, 10);
  }
  // none's level stays its own
  expect(none.level).toBeCloseTo(materials.none.piece.level, 10);
  expect(none.level).toBeLessThan(0);
});

test("a share of 0 leaves the surface out", async ({ page }) => {
  const options = { seed: 3, material: "stone", surface: "glass" };
  expect(
    await hashWith(
      page,
      "voicing.sounds.flat.surfaceShare = 0",
      "flat",
      options
    )
  ).toBe(BASELINE["flat stone"]);
  const half = await hashWith(
    page,
    "voicing.sounds.flat.surfaceShare = 0.5",
    "flat",
    options
  );
  expect(half).not.toBe(BASELINE["flat stone"]);
  expect(half).not.toBe(await hashOf(page, "flat", options));
  // The voicing given is no longer in force
  expect(await hashOf(page, "flat", { seed: 3, material: "stone" })).toBe(
    BASELINE["flat stone"]
  );
});

test("a voicing's own correction for the clip is used", async ({ page }) => {
  expect(
    await hashWith(
      page,
      "voicing.recording = { low: 0, lowHz: 300, tilt: 0 }",
      "flat",
      { seed: 3, material: "stone" }
    )
  ).not.toBe(BASELINE["flat stone"]);
});

test("a pair's own sound is used for that meeting only", async ({ page }) => {
  const pair = `const { bands, hits, contact, gain, clip } = voicing.sounds.cap;
    voicing.pairs["flat|stone|glass"] = { bands, hits, contact, gain, clip };`;
  expect(
    await hashWith(page, pair, "flat", {
      seed: 3,
      material: "stone",
      surface: "glass",
    })
  ).toBe(
    // (used as it is: with no numbers of stone's own applied)
    await hashWith(
      page,
      "voicing.materials.stone.piece = { pitch: 1, tilt: 0, length: 1, contact: 1 };",
      "cap",
      { seed: 3, material: "stone" }
    )
  );
  expect(
    await hashWith(page, pair, "flat", {
      seed: 3,
      material: "stone",
      surface: "metal",
    })
  ).toBe(
    await hashOf(page, "flat", { seed: 3, material: "stone", surface: "metal" })
  );
  expect(
    await hashWith(page, pair, "flat", {
      seed: 3,
      material: "wood",
      surface: "glass",
    })
  ).toBe(
    await hashOf(page, "flat", { seed: 3, material: "wood", surface: "glass" })
  );
});

test("a smash is the capstone on the wall, then the wall on what is under it", async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const { clack } = window.app.$sound;
    const options = { seed: 3, material: "metal", surface: "wood" };
    const smash = clack.synth("smash", { ...options, beneath: "glass" });
    const other = clack.synth("smash", { ...options, beneath: "stone" });
    const knock = clack.synth("capStack", options);
    const plain = clack.synth("capStack", { seed: 3, material: "metal" });
    const slapAt = Math.round(clack.FLATTEN_TIME * clack.SAMPLE_RATE);
    // The spread of smash / part over the samples before the slap (past
    // the first 8, which each sound eases in; a part may end before it): none if they are the same
    // sound at another level
    const spread = (part) => {
      let low = Infinity,
        high = -Infinity;
      for (let i = 8; i < Math.min(slapAt, part.length); i++) {
        if (Math.abs(part[i]) < 1e-3) continue;
        const ratio = smash[i] / part[i];
        low = Math.min(low, ratio);
        high = Math.max(high, ratio);
      }
      return high - low;
    };
    let differs = smash.length !== other.length;
    for (let i = 0; i < smash.length && !differs; i++) {
      differs = smash[i] !== other[i];
    }
    return { knock: spread(knock), plain: spread(plain), differs };
  });
  expect(result.knock).toBeLessThan(1e-3);
  expect(result.plain).toBeGreaterThan(0.1);
  expect(result.differs).toBe(true);
});

const GAME = `[Size "5"]

1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2 5. 2c3<11 b2+ 6. a3> c4- 7. b3> a2+ 8. Sd1 e1 9. d1> a4 10. 2c3>11`;

// A wall on a flat, beside a capstone
const WALL_ON_FLAT = `[Size "5"]
[TPS "x5/x5/x2,1C,21S,x/x5/x5 1 3"]

3. c3>`;

// Each ply's landings as "name@square/under[/below]": what is under one as
// its kind and owner, "-" for the board
const landingsOf = (page) =>
  page.evaluate(() => {
    const what = (piece) => (piece ? piece.kind + piece.player : "-");
    return window.app.$store.state.game.ptn.allPlies.map(
      (ply) =>
        `${ply.text}: ` +
        window.app.$sound
          .landingsOf(ply)
          .map(
            ({ name, square, under, below }) =>
              `${name}@${square}/${what(under)}` +
              (below === undefined ? "" : "/" + what(below))
          )
          .join(" ")
    );
  });

test("each landing says what is under it", async ({ page }) => {
  await loadPTN(page, GAME);
  expect(await landingsOf(page)).toEqual([
    "a1: flat@a1/-",
    "e5: flat@e5/-",
    "c3: flat@c3/-",
    "Sc4: wall@c4/-",
    "Cd3: cap@d3/-",
    "a2: flat@a2/-",
    "d3<: capStack@c3/flat1",
    "b2: flat@b2/-",
    "2c3<11: flat@b3/- cap@a3/-",
    "b2+: flatStack@b3/flat1",
    "a3>: capStack@b3/flat2",
    "c4-: wall@c3/-",
    "b3>*: smash@c3/wall2/-",
    "a2+: flat@a3/-",
    "Sd1: wall@d1/-",
    "e1: flat@e1/-",
    "d1>: wallStack@e1/flat2",
    "a4: flat@a4/-",
    "2c3>11: flat@d3/- cap@e3/-",
  ]);
  await loadPTN(page, WALL_ON_FLAT);
  expect(await landingsOf(page)).toEqual(["c3>*: smash@d3/wall1/flat2"]);
});

const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );

const dispatch = (page, action, payload) =>
  page.evaluate(
    ([action, payload]) => window.app.$store.dispatch(action, payload),
    [action, payload]
  );

test.describe("what a landing lands on", () => {
  // Software rendering can take seconds to build the 3D scene
  test.describe.configure({ timeout: 180000 });
  const SAVED = "surfaces-test";

  test.beforeEach(async ({ page }) => {
    // No audio: what the player is asked for is what is tested
    await page.evaluate(() =>
      window.app.$sound.player.setContextFactory(() => {
        throw new Error("No audio in this test");
      })
    );
    await setUI(page, "animateBoard", true);
    await setUI(page, "sound", "moves");
    await setUI(page, "soundVolume", 80);
  });

  test.afterEach(async ({ page }) => {
    await page.evaluate(async (saved) => {
      const { state, dispatch } = window.app.$store;
      for (const key of [
        "board3D",
        "board25D",
        "board3DMaterials",
        "board3DMaterialsOverTheme",
      ]) {
        await dispatch("ui/SET_UI", [key, state.ui.defaults[key]]);
      }
      await dispatch("ui/SET_UI", ["themeID", "classic"]);
      await dispatch("ui/SET_UI", [
        "themes",
        state.ui.themes.filter((theme) => !theme.id.startsWith(saved)),
      ]);
      window.app.$sound.player.setContextFactory(null);
    }, SAVED);
  });

  const setView = (page, view) =>
    page.evaluate(async (view) => {
      const { dispatch } = window.app.$store;
      // board25D first, so as never to pass through the other tilted view
      if (view !== "2d") {
        await dispatch("ui/SET_UI", ["board25D", view === "2.5d"]);
      }
      await dispatch("ui/SET_UI", ["board3D", view !== "2d"]);
    }, view);

  // A copy of classic, saved and shown, with these colours and more
  const saveCopy = (page, colors, more = {}) =>
    page.evaluate(
      async ([saved, colors, more]) => {
        const { state, getters, dispatch } = window.app.$store;
        const theme = JSON.parse(
          JSON.stringify(getters["ui/theme"]("classic"))
        );
        const copy = {
          ...theme,
          ...more,
          id: `${saved}-classic`,
          name: "Surfaces test classic",
          isBuiltIn: false,
          colors: { ...theme.colors, ...colors },
        };
        await dispatch("ui/SET_UI", [
          "themes",
          [...state.ui.themes.filter((t) => t.id !== copy.id), copy],
        ]);
        await dispatch("ui/SET_UI", ["themeID", copy.id]);
      },
      [SAVED, colors, more]
    );

  const forget = (page) =>
    page.evaluate(() => (window.app.$sound.player.history.length = 0));

  // What the player was asked for, as "name material/surface[/beneath]"
  const asked = (page) =>
    page.evaluate(() =>
      window.app.$sound.player.history.map(
        ({ name, material, surface, beneath }) =>
          `${name} ${material}/${surface}` +
          (beneath === undefined ? "" : `/${beneath}`)
      )
    );

  // What the landings of `plies`, played in a new game, are asked as
  const landingsIn = async (page, plies) => {
    await loadPTN(page, '[Size "5"]');
    await forget(page);
    for (const ply of plies) {
      await dispatch(page, "game/INSERT_PLY", ply);
    }
    return asked(page);
  };

  // Black's flat, White's flat, then White's onto Black's
  const ONTO = ["a1", "b1", "b1<"];
  // Black's flat, White's flat, White's capstone, Black's wall, and the
  // capstone flattening it
  const SMASH = ["a1", "b1", "Ca2", "Sb2", "a2>"];

  const PIECES = {
    sync: false,
    1: { flat: { texture: "wood" }, cap: { texture: "stone" } },
    2: { flat: { texture: "metal" } },
  };

  test("in 2D and 2.5D a landing sounds the materials 3D would show", async ({
    page,
  }) => {
    await setUI(page, "board3DMaterials", {
      all: null,
      board: { texture: "stone" },
      players: PIECES,
    });
    for (const view of ["2d", "2.5d"]) {
      await setView(page, view);
      expect(await landingsIn(page, ONTO), view).toEqual([
        "flat metal/stone",
        "flat wood/stone",
        "flatStack wood/metal",
      ]);
      expect((await landingsIn(page, SMASH))[4], view).toBe(
        "smash stone/metal/stone"
      );
    }
  });

  test("in 3D a piece on the board sounds the square's material, and one on a stack the piece beneath's", async ({
    page,
  }) => {
    await setView(page, "3d");
    await setUI(page, "board3DMaterials", {
      all: null,
      board: { texture: "stone" },
      players: PIECES,
    });
    expect(await landingsIn(page, ONTO)).toEqual([
      "flat metal/stone",
      "flat wood/stone",
      "flatStack wood/metal",
    ]);
  });

  test("light and dark squares sound their own materials where both are drawn", async ({
    page,
  }) => {
    await setView(page, "3d");
    const materials = {
      all: null,
      board1: { texture: "wood" },
      board2: { texture: "metal" },
      players: { sync: true, 1: { flat: { texture: "stone" } } },
    };
    await saveCopy(page, {}, { boardChecker: true });
    await setUI(page, "board3DMaterials", materials);
    await setUI(page, "board3DMaterialsOverTheme", true);
    // a1 is a dark square, b1 a light one
    expect((await landingsIn(page, ONTO)).slice(0, 2)).toEqual([
      "flat stone/metal",
      "flat stone/wood",
    ]);
    await saveCopy(page, {}, { boardChecker: false });
    expect((await landingsIn(page, ONTO)).slice(0, 2)).toEqual([
      "flat stone/wood",
      "flat stone/wood",
    ]);
  });

  test("a see-through piece beneath, or square, sounds glass", async ({
    page,
  }) => {
    const colors = await page.evaluate(
      () => window.app.$store.getters["ui/theme"]("classic").colors
    );
    await saveCopy(page, { player2flat: colors.player2flat + "80" });
    await setView(page, "3d");
    await setUI(page, "board3DMaterials", {
      all: { texture: "wood" },
      players: { sync: true },
    });
    await setUI(page, "board3DMaterialsOverTheme", true);
    expect(await landingsIn(page, ONTO)).toEqual([
      "flat glass/wood",
      "flat wood/wood",
      "flatStack wood/glass",
    ]);
    await saveCopy(page, { board1: colors.board1 + "80" });
    expect((await landingsIn(page, ONTO))[1]).toBe("flat wood/glass");
  });

  test("a smash sounds the wall and what is under it", async ({ page }) => {
    await setView(page, "3d");
    await setUI(page, "board3DMaterials", {
      all: null,
      board: { texture: "wood" },
      players: PIECES,
    });
    expect((await landingsIn(page, SMASH))[4]).toBe("smash stone/metal/wood");
  });

  test("pieces set down by taps sound what they are set down on", async ({
    page,
  }) => {
    await setView(page, "3d");
    await setUI(page, "board3DMaterials", {
      all: null,
      board: { texture: "metal" },
      players: { sync: true, 1: PIECES[1] },
    });
    // c3 holds White's flat under White's capstone; d3 is empty
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2');
    const tap = (square) => dispatch(page, "game/SELECT_SQUARE", { square });
    await tap("c3");
    await forget(page);
    await tap("d3");
    await tap("d3");
    expect(await asked(page)).toEqual([
      "flat wood/metal",
      "capStack stone/wood",
    ]);
  });

  test("a piece beneath with no owner sounds the default material", async ({
    page,
  }) => {
    await setView(page, "3d");
    const surface = await page.evaluate(() =>
      window.app.$sound.surfaceOf(window.app.$store.state, {
        name: "flatStack",
        square: "a1",
        under: { player: 0, kind: "flat" },
      })
    );
    expect(surface).toEqual({ surface: "none" });
  });
});

test.describe("the player and its worker", () => {
  test.describe.configure({ timeout: 120000 });
  const NO_WORKER = /^(1|true|yes)$/i.test(process.env.NO_SOUND_WORKER || "");

  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.setContextFactory(null);
      player.history.length = 0;
    });
  });
  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.tuneVoicing(null);
      player.setContextFactory(null);
    });
  });

  const ready = (page, ...pool) =>
    page.evaluate((pool) => window.app.$sound.player.ready(...pool), pool);

  // A running context that notes the length of each buffer it is asked
  // for, in window.__lengths, and each start() in window.__starts
  const useNotingContext = (page) =>
    page.evaluate(() => {
      window.__lengths = [];
      window.__starts = [];
      window.app.$sound.player.setContextFactory(() => ({
        state: "running",
        currentTime: 0,
        destination: {},
        resume: () => Promise.resolve(),
        close: () => Promise.resolve(),
        createBuffer: (channels, length) => {
          window.__lengths.push(length);
          return { copyToChannel() {} };
        },
        createGain: () => ({ gain: {}, connect() {} }),
        createBufferSource: () => ({
          connect() {},
          start: (time) => window.__starts.push(time),
          stop() {},
        }),
      }));
    });

  const lengthOf = (page, name, options) =>
    page.evaluate(
      ([name, options]) => window.app.$sound.clack.synth(name, options).length,
      [name, options]
    );

  test("a landing is made as its pair, at once where it was not made ahead", async ({
    page,
  }) => {
    await useNotingContext(page);
    const dropped = await page.evaluate(() => {
      const { player } = window.app.$sound;
      const before = player.made.dropped;
      player.play([
        { name: "flat", material: "wood" },
        { name: "flat", material: "wood", surface: "glass" },
        {
          name: "smash",
          material: "metal",
          surface: "wood",
          beneath: "glass",
        },
      ]);
      return player.made.dropped - before;
    });
    const plain = await lengthOf(page, "flat", { material: "wood" });
    const pair = await lengthOf(page, "flat", {
      material: "wood",
      surface: "glass",
    });
    const smash = await lengthOf(page, "smash", {
      material: "metal",
      surface: "wood",
      beneath: "glass",
    });
    expect(pair).not.toBe(plain);
    expect(smash).not.toBe(
      await lengthOf(page, "smash", { material: "metal", surface: "wood" })
    );
    expect(await page.evaluate(() => window.__lengths)).toEqual([
      plain,
      pair,
      smash,
    ]);
    expect(await page.evaluate(() => window.__starts)).toEqual([0, 0, 0]);
    expect(dropped).toBe(0);
  });

  test("the pairs in use are made ahead, and no others", async ({ page }) => {
    await page.evaluate(() =>
      window.app.$sound.player.primeLooks({
        flats: ["wood"],
        caps: ["metal"],
        boards: ["stone"],
      })
    );
    const made = [
      ["flat", "wood", "stone"],
      ["wall", "wood", "stone"],
      ["cap", "metal", "stone"],
      ["flatStack", "wood", "wood"],
      ["wallStack", "wood", "wood"],
      ["capStack", "metal", "wood"],
      ["smash", "metal", "wood", "stone"],
      ["smash", "metal", "wood", "wood"],
    ];
    for (const pool of made) {
      await expect
        .poll(() => ready(page, ...pool), {
          message: pool.join(" "),
          timeout: 30000,
        })
        .toBe(2);
    }
    for (const pool of [
      ["flat", "wood", "glass"],
      ["flat", "wood"],
      ["flat", "metal", "stone"],
      ["cap", "wood", "stone"],
      ["slap", "wood"],
      ["slap", "wood", "wood"],
      ["smash", "metal", "wood"],
    ]) {
      expect(await ready(page, ...pool), pool.join(" ")).toBe(0);
    }
    // Other looks come into use: the old pairs are no longer kept
    await page.evaluate(() =>
      window.app.$sound.player.primeLooks({
        flats: ["none"],
        caps: ["none"],
        boards: ["none"],
      })
    );
    expect(await ready(page, "flat", "wood", "stone")).toBe(0);
    await expect
      .poll(() => ready(page, "smash", "none", "none", "none"), {
        timeout: 30000,
      })
      .toBe(2);
  });

  test("turning sound on makes the pairs in use ahead", async ({ page }) => {
    await setUI(page, "sound", "off");
    await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
    expect(await ready(page, "flat", "none", "none")).toBe(0);
    await setUI(page, "soundVolume", 80);
    await setUI(page, "sound", "moves");
    await expect
      .poll(() => ready(page, "flat", "none", "none"), { timeout: 30000 })
      .toBe(2);
    await expect
      .poll(() => ready(page, "capStack", "none", "none"), { timeout: 30000 })
      .toBe(2);
    expect(await ready(page, "flat", "none")).toBe(0);
  });

  test("a new voicing drops what was made with the old", async ({ page }) => {
    await page.evaluate(() => window.app.$sound.player.prime("wood"));
    await expect
      .poll(() => ready(page, "flat", "wood"), { timeout: 30000 })
      .toBe(2);
    const left = await page.evaluate(() => {
      const { clack, player } = window.app.$sound;
      const voicing = JSON.parse(JSON.stringify(clack.VOICING));
      voicing.materials.wood.piece.length = 2;
      player.tuneVoicing(voicing);
      return player.ready("flat", "wood");
    });
    expect(left).toBe(0);
    await expect
      .poll(() => ready(page, "flat", "wood"), { timeout: 30000 })
      .toBe(2);
    // Made anew with the new numbers: twice as long a ring and more
    await useNotingContext(page);
    await page.evaluate(() => window.app.$sound.player.prime("wood"));
    await expect
      .poll(() => ready(page, "flat", "wood"), { timeout: 30000 })
      .toBe(2);
    await page.evaluate(() =>
      window.app.$sound.player.play([{ name: "flat", material: "wood" }])
    );
    expect(await page.evaluate(() => window.__lengths)).toEqual([
      await lengthOf(page, "flat", { material: "wood" }),
    ]);
    expect(await page.evaluate(() => window.__lengths[0])).toBeGreaterThan(
      6363 * 1.5
    );
  });

  test("the worker makes a pair as the main thread does, in the voicing given", async ({
    page,
  }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    const both = () =>
      page.evaluate(async () => {
        const { clack, player } = window.app.$sound;
        const hash = (x) => {
          const u = new Uint32Array(x.buffer, x.byteOffset, x.length);
          let h = 0x811c9dc5;
          for (const v of u) h = Math.imul(h ^ v, 0x01000193) >>> 0;
          return `${x.length}:${h.toString(16)}`;
        };
        const options = {
          seed: 3,
          material: "metal",
          surface: "wood",
          beneath: "glass",
        };
        const before = player.made.worker;
        const there = hash(await player.makeSound("smash", options));
        return {
          there,
          here: hash(clack.synth("smash", options)),
          inWorker: player.made.worker - before,
        };
      });
    const file = await both();
    expect(file.there).toBe(file.here);
    expect(file.inWorker).toBe(1);
    await page.evaluate(() => {
      const { clack, player } = window.app.$sound;
      const voicing = JSON.parse(JSON.stringify(clack.VOICING));
      voicing.materials.glass.surface.pitch = 2;
      voicing.sounds.slap.surfaceShare = 0.5;
      player.tuneVoicing(voicing);
    });
    const tuned = await both();
    expect(tuned.there).toBe(tuned.here);
    expect(tuned.there).not.toBe(file.there);
    await page.evaluate(() => window.app.$sound.player.tuneVoicing(null));
    expect((await both()).there).toBe(file.there);
  });
});
