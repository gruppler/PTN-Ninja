import { getSyncedMainlinePlyIDs } from "../bots/liveFollow";
import { changesOf, landingsOf, player, returnOf, varied } from "../sound";
import { DROP_GAP, PIECE_TRANSITION } from "../sound/timing";
// What each landing lands on
import {
  looksInUse,
  pieceMaterial,
  squareMaterial,
  surfaceOf,
} from "../sound/surfaces";
// The 3D board's slow motion (a developer's tool), while its scene shows
import {
  motionFactor,
  onSlowMotion,
  sceneHoldsSounds,
  sceneShown,
  soundFactor,
} from "../scene3d/slowMotion";
import { animationSpeedOf } from "../utils/animationSpeed";

// How long a piece takes to travel to its square, in seconds. Mirrors
// $transition-duration in src/css/quasar.variables.scss. The 3D arcs are
// timed to it and to DROP_GAP (src/scene3d/motion.js).
export { PIECE_TRANSITION };

// Seconds between the landings of one move's pieces
export { DROP_GAP };

// How far through its motion a piece looks landed. Every view moves pieces
// on $transition-easing, which comes to rest gently, and a piece's sound
// plays at its motion's end. A 3D piece is down (within 0.01 of its resting
// height) 0.94 to 0.96 of the way through, as measured at 1× and 0.25×; a
// 2D or 2.5D one within 2 pixels of its square 0.93 of the way through,
// measured alike. At 1× its sound is that little after;
// slowed, the creep between stretches with it.
const LOOKS_LANDED_3D = 0.95;
const LOOKS_LANDED_2D = 0.93;

// How many times as long the pieces' sounds wait for their landings, on
// every view: the 3D board's slow motion over Animation Speed. Slowed, a
// sound comes as long after the piece looks landed as it does at 1×, not
// that many times as long; sped up, at the motion's end, as at 1×.
const landingStretch = (rate, inScene) => {
  if (!(rate < 1)) return 1 / rate;
  const landed = inScene ? LOOKS_LANDED_3D : LOOKS_LANDED_2D;
  return (landed + (1 - landed) * rate) / rate;
};
const stretchOf = (state) =>
  landingStretch(animationSpeedOf(state.ui) / soundFactor(), sceneShown());

// The look a player's piece of `kind` sounds, as the board shows it now
// (sound/surfaces.js's pieceMaterial)
export const materialOf = pieceMaterial;

// The kind of piece a sound is of: a flattened wall is the capstone's
const SOUND_KIND = {
  cap: "cap",
  capStack: "cap",
  smash: "cap",
  wall: "wall",
  wallStack: "wall",
};
const kindOfSound = (name) => SOUND_KIND[name] || "flat";

// Identifies the newest ply, so that a plain APPEND_PLY, which adds one at the
// end of the game, can be told from one that added nothing.
const signatureOf = (state) => {
  const plies = state.game.ptn ? state.game.ptn.allPlies : [];
  const ply = plies[plies.length - 1];
  return ply ? `${state.game.name}|${plies.length}|${ply.id}|${ply.text}` : "";
};

// How many plies of a live game's main line the server has confirmed. A live
// move advances it; a duplicate or an illegal one doesn't.
const syncedOf = (state) => {
  const config = state.game.config;
  const count = config && config.playtakLive ? config.playtakSyncedMainline : 0;
  return { name: state.game.name, count: parseInt(count, 10) || 0 };
};

// The ply the board is on, if it is done: a move made on the board or as text
// leaves the board there, whether the move is new or one the game already had
const positionOf = (state) => {
  const position = state.game.position;
  const ply = position && position.plyIsDone ? position.ply : null;
  return ply ? `${state.game.name}|${ply.id}|${ply.text}` : "";
};

// The pieces in hand while a move is being made on the board, how many
// squares the move has reached (1 while it is still on its own square), the
// square it started from, and the game it is made in. `taken`, the pieces it
// took from there, is filled in from the hand as it left it (takenOf), and
// `lowered`, how many it has set back down there, from the hands before
// (loweredOf).
const handOf = (state) => {
  const selected = state.game.selected;
  const squares = selected && selected.squares ? selected.squares : [];
  return {
    game: state.game.name,
    pieces: selected && selected.pieces ? selected.pieces.map((p) => p.id) : [],
    squares: squares.length,
    origin: squares.length ? squares[0].static.coord : null,
    taken: [],
    lowered: 0,
  };
};

// Whether two hands are the same move, still on its own square
const inPlace = (before, after) =>
  before.squares === 1 &&
  after.squares === 1 &&
  before.game === after.game &&
  before.origin === after.origin;

// How many pieces a move still on its own square has set back down there:
// fewer in hand counts up, more picked up again counts down
const loweredOf = (before, after) =>
  inPlace(before, after)
    ? Math.max(0, before.lowered + before.pieces.length - after.pieces.length)
    : 0;

// The pieces a move made by taps has taken from its own square, once it has
// left it: those in hand as it left, kept until the move ends
const takenOf = (before, after) =>
  after.squares >= 2
    ? before.squares >= 2
      ? before.taken
      : before.pieces
    : [];

// Where the board is in the game, done or not, and the ply before it
const placeOf = (state) => {
  const position = state.game.position;
  return {
    game: state.game.name,
    plyID: position ? position.plyID : -1,
    isDone: Boolean(position && position.plyIsDone),
    prevID: position && position.prevPly ? position.prevPly.id : -1,
    tps: position ? position.tps : "",
  };
};

// Where the game stands, as each kind of move is told from the last mutation
const seenOf = (state) => ({
  signature: signatureOf(state),
  synced: syncedOf(state),
  position: positionOf(state),
  place: placeOf(state),
  hand: handOf(state),
});

// The mutations that move the board through the game
const NAVIGATION = [
  "game/FIRST",
  "game/LAST",
  "game/PREV",
  "game/NEXT",
  "game/GO_TO_PLY",
  "game/SET_TARGET",
];

// The one ply a step through the game did or took back, with `back` for one
// taken back, or null for anything else: no step, a jump of more than one
// ply, or another game. A ply not done is where the board is before it, as
// the ply before it done is.
const stepOf = (before, after, state) => {
  if (before.game !== after.game) return null;
  const same = (a, plyID, isDone) => a.plyID === plyID && a.isDone === isDone;
  const plies = state.game.ptn.allPlies;
  if (
    after.isDone &&
    (same(before, after.plyID, false) || same(before, after.prevID, true))
  ) {
    return { ply: plies[after.plyID], back: false };
  }
  if (
    before.isDone &&
    (same(after, before.plyID, false) || same(after, before.prevID, true))
  ) {
    return { ply: plies[before.plyID], back: true };
  }
  return null;
};

// A jump of several plies lands every piece at once. All of their sounds
// together would be one loud crash: at most this many are heard, as unlike
// each other as there are, this many seconds apart from when they land.
const JUMP_SOUNDS = 6;
const JUMP_GAP = 0.025;
// How much quieter each is, by how many there are (a power of it), so that
// the clatter is little louder than a move
const JUMP_FADE = -0.35;

// What a jump through the game lands, or none if it wasn't one: the same
// place, or another game
const jumpOf = (before, after) =>
  before.game === after.game &&
  before.tps &&
  after.tps &&
  before.tps !== after.tps
    ? changesOf(before.tps, after.tps)
    : [];

// The gain the stored volume (0 to 100) asks for, from 0 to 1. An embed's URL
// gives it as a string, which may not be a number at all.
export const gainOf = (volume) => {
  const gain = Number(volume) / 100;
  return Number.isFinite(gain) ? Math.min(1, Math.max(0, gain)) : 0;
};

const newestPly = (state) => {
  const plies = state.game.ptn.allPlies;
  return plies[plies.length - 1];
};

// The live move just confirmed: the main-line ply at the synced count. It need
// not be last in allPlies: a spectator's move it displaced may come after it.
const syncedPly = (state) => {
  const plies = state.game.ptn.allPlies;
  const ids = getSyncedMainlinePlyIDs(plies, state.game.config);
  return ids && ids.length ? plies[ids[ids.length - 1]] : null;
};

// The ply a mutation made, or null when it made none
const plyMade = ({ type, payload }, before, after, state) => {
  if (type === "game/APPEND_PLY" && payload && payload.playtakLive) {
    const advanced =
      after.synced.name === before.synced.name &&
      after.synced.count > before.synced.count;
    return advanced ? syncedPly(state) : null;
  }
  if (type === "game/APPEND_PLY") {
    const added = after.signature && after.signature !== before.signature;
    return added ? newestPly(state) : null;
  }
  if (type === "game/INSERT_PLY" || type === "game/INSERT_PLY_INTERACTIVE") {
    const moved = after.position && after.position !== before.position;
    return moved ? state.game.position.ply : null;
  }
  return null;
};

// The pieces a tap or a move hotkey set down, of those that were in hand:
// fewer are in hand than before, and some still are, either past the move's
// own square or on it. (The tap that sets down the last of them ends the
// move: see settled and returned, or the ply it completes.)
const setDown = (before, after) => {
  if (!after.pieces.length) return [];
  if (after.squares < 2 && !inPlace(before, after)) return [];
  return before.pieces.filter((id) => !after.pieces.includes(id));
};

// The pieces a move that never left its own square set down there as it
// ended, by a tap, a move hotkey, Escape or choosing a piece from the
// reserve: all of them still on that square, in the same game. A whole hand
// put back lands as the rest of one partly set down does.
const settled = (state, before, after) => {
  if (
    before.squares !== 1 ||
    after.squares > 0 ||
    !before.pieces.length ||
    before.game !== state.game.name
  ) {
    return [];
  }
  const pieces = state.game.board.pieces;
  return before.pieces.every(
    (id) => pieces[id] && pieces[id].square === before.origin
  )
    ? before.pieces
    : [];
};

// The pieces a move made by taps returned to its own square: it had left it,
// and it has ended, in the same game, with every piece it took back there
// (called back by Escape, by a tap on that square, or by choosing a piece
// from the reserve), not played
const returned = (state, before, after) => {
  if (
    before.squares < 2 ||
    after.squares > 0 ||
    !before.taken.length ||
    before.game !== state.game.name
  ) {
    return [];
  }
  const pieces = state.game.board.pieces;
  return before.taken.every(
    (id) => pieces[id] && pieces[id].square === before.origin
  )
    ? before.taken
    : [];
};

// The sound of pieces being set down together, as the board now holds them:
// named for the one on top, and on a stack if anything lies under them
const landingOf = (state, ids) => {
  // Nothing set down, or no board yet: asked on every mutation, including
  // those before the first game is shown
  if (!ids.length || !state.game.board) return null;
  const pieces = state.game.board.pieces;
  const group = ids
    .map((id) => pieces[id])
    .filter(Boolean)
    .sort((a, b) => a.z - b.z);
  if (!group.length) return null;
  const top = group[group.length - 1];
  const kind = top.isCapstone ? "cap" : top.isStanding ? "wall" : "flat";
  // What they are set down on: the piece under the lowest of them, or the
  // square
  const lowest = group[0];
  const under =
    lowest.z > 0 &&
    Object.values(pieces).find(
      (piece) => piece.square === lowest.square && piece.z === lowest.z - 1
    );
  return {
    name: lowest.z > 0 ? kind + "Stack" : kind,
    material: materialOf(state, top.color, kind),
    surface: under
      ? materialOf(state, under.color, "flat")
      : squareMaterial(state, lowest.square),
  };
};

// Whether the person wants to hear moves at all
const isOn = (state) =>
  state.ui.sound !== "off" && gainOf(state.ui.soundVolume) > 0;

export default ({ store }) => {
  let seen = seenOf(store.state);
  // Sounds are made ahead of need only for someone who will hear them, in
  // the looks in use: each new one as it comes into use
  let inUse = "";
  const primeInUse = (state) => {
    const looks = looksInUse(state);
    const key = JSON.stringify(looks);
    if (key !== inUse) player.primeLooks(looks);
    inUse = key;
  };
  let on = isOn(store.state);
  if (on) primeInUse(store.state);

  // Some browsers (Safari) start audio only while a gesture is being handled,
  // and a live move arrives outside of one: start it on the first touch
  const gestures = ["pointerdown", "keydown"];
  const options = { capture: true, passive: true };
  const unlock = () => {
    if (!isOn(store.state)) return;
    player.unlock();
    if (player.context && player.context.state === "running") {
      gestures.forEach((type) =>
        document.removeEventListener(type, unlock, options)
      );
    }
  };
  gestures.forEach((type) => document.addEventListener(type, unlock, options));

  // The 3D scene's clock changes its rate where it is, so that pieces in
  // the air come down sooner or later (Animation Speed or slow motion
  // changed): the sounds of their landings move with them. The 2D and 2.5D
  // boards' transitions under way keep their durations, and so do their
  // sounds.
  let speed = animationSpeedOf(store.state.ui);
  let slowed = motionFactor();
  onSlowMotion((factor) => {
    if (sceneShown()) player.retime(factor / slowed);
    slowed = factor;
    player.spread(stretchOf(store.state));
  });
  player.spread(stretchOf(store.state));

  // Runs inside the commit of the move: a failure here must not undo it
  store.subscribe((mutation, state) => {
    try {
      onMutation(mutation, state);
    } catch (error) {
      console.error(error);
    }
  });

  function onMutation(mutation, state) {
    const nextSpeed = animationSpeedOf(state.ui);
    if (nextSpeed !== speed) {
      if (sceneShown()) player.retime(speed / nextSpeed);
      speed = nextSpeed;
    }
    // (the scene shown or hidden changes it too: slow motion is the 3D
    // board's alone)
    player.spread(stretchOf(state));

    const wasOn = on;
    on = isOn(state);
    if (on && !wasOn) {
      inUse = "";
      primeInUse(state);
    } else if (
      on &&
      (mutation.type === "ui/SET_UI" || mutation.type === "ui/SET_THEME")
    ) {
      primeInUse(state);
    }

    const before = seen;
    seen = seenOf(state);
    if (mutation.type === "game/SET_GAME") {
      // A move can re-init the game while it is being made (a tap that turns
      // a flat into a wall the game already has), which commits SET_GAME
      // just before the move's own mutation is seen. Where the board was
      // before the move is still where it was before SET_GAME.
      seen.position = before.position;
      seen.place = before.place;
      seen.hand = before.hand;
    }
    seen.hand.taken = takenOf(before.hand, seen.hand);
    seen.hand.lowered = loweredOf(before.hand, seen.hand);
    const { type, payload } = mutation;

    // A move made by taps called back: the pieces it took land together
    // back on its own square, as pieces set down do
    const back = landingOf(state, returned(state, before.hand, seen.hand));
    if (back && on && state.ui.sound !== "live") {
      player.play([back], {
        delay: state.ui.animateBoard ? PIECE_TRANSITION * stretchOf(state) : 0,
        volume: gainOf(state.ui.soundVolume),
        held: sceneHoldsSounds(),
      });
    }

    // A move that never left its own square ended there: what was still in
    // hand lands on it
    if (
      [
        "game/SELECT_SQUARE",
        "game/SELECT_DROP_PIECES",
        "game/CANCEL_MOVE",
        "game/SELECT_PIECE",
      ].includes(type)
    ) {
      const rest = landingOf(state, settled(state, before.hand, seen.hand));
      if (rest && on && state.ui.sound !== "live") {
        player.play([rest], {
          delay: state.ui.animateBoard
            ? PIECE_TRANSITION * stretchOf(state)
            : 0,
          volume: gainOf(state.ui.soundVolume),
          held: sceneHoldsSounds(),
        });
      }
    }

    // A move being made on the board, one tap or move hotkey at a time
    // (SELECT_DROP_PIECES): each piece set down lands when it gets there
    if (type === "game/SELECT_SQUARE" || type === "game/SELECT_DROP_PIECES") {
      const landing = landingOf(state, setDown(before.hand, seen.hand));
      if (landing && on && state.ui.sound !== "live") {
        player.play([landing], {
          delay: state.ui.animateBoard
            ? PIECE_TRANSITION * stretchOf(state)
            : 0,
          volume: gainOf(state.ui.soundVolume),
          held: sceneHoldsSounds(),
        });
      }
      return;
    }

    // A step through the game, animated and not passed over without being
    // shown (`quiet`: the scrub bar, a wheel's steps before its last), with
    // Navigation Sounds: the pieces land as they do in a move, or taken back;
    // a jump of several plies, as a short clatter of what it lands
    if (NAVIGATION.includes(type)) {
      if (
        !on ||
        state.ui.sound !== "moves" ||
        !state.ui.soundNavigation ||
        !state.ui.animateBoard ||
        (payload && payload.quiet)
      ) {
        return;
      }
      const slowed = stretchOf(state);
      const volume = gainOf(state.ui.soundVolume);
      const timing = {
        delay: PIECE_TRANSITION * slowed,
        held: sceneHoldsSounds(),
      };
      // (a piece back in its reserve, or a move taken back, sounds alone:
      // the board no longer has what it lands on)
      const soundOf = (landing, onBoard) => ({
        name: landing.name,
        material: materialOf(state, landing.player, kindOfSound(landing.name)),
        ...(onBoard ? surfaceOf(state, landing) : {}),
      });

      const step = stepOf(before.place, seen.place, state);
      if (!step) {
        const sounds = varied(
          jumpOf(before.place, seen.place).map((landing) =>
            soundOf(landing, Boolean(landing.square))
          ),
          JUMP_SOUNDS,
          (sound) => Object.values(sound).join("|")
        );
        if (!sounds.length) return;
        player.play(sounds, {
          ...timing,
          gap: JUMP_GAP * slowed,
          volume: volume * sounds.length ** JUMP_FADE,
        });
        return;
      }
      if (!step.ply || !step.ply.tpsBefore) return;
      const config = state.game.config || {};
      const landings = step.back
        ? returnOf(step.ply, {
            piled: Boolean(state.ui.board3D),
            size: config.size,
            counts: config.pieceCounts && config.pieceCounts[step.ply.color],
          })
        : landingsOf(step.ply);
      const sounds = landings.map((landing) => soundOf(landing, !step.back));
      if (!sounds.length) return;
      // A spread taken back: on the 3D board its pieces fly longer the
      // further they come (motion.js's arcDuration), a DROP_GAP a square; on
      // the 2D and 2.5D boards they all land at once, as a jump's do
      const atOnce = step.back && !sceneShown();
      player.play(sounds, {
        ...timing,
        gap: (atOnce ? JUMP_GAP : DROP_GAP) * slowed,
        volume: atOnce ? volume * sounds.length ** JUMP_FADE : volume,
      });
      return;
    }

    const ply = plyMade(mutation, before, seen, state);
    if (!ply) return;

    const live = Boolean(
      type === "game/APPEND_PLY" && payload && payload.playtakLive
    );
    if (!on) return;
    if (state.ui.sound === "live" && !live) return;
    const volume = gainOf(state.ui.soundVolume);

    const sounds = landingsOf(ply).map((landing) => ({
      name: landing.name,
      material: materialOf(state, landing.player, kindOfSound(landing.name)),
      ...surfaceOf(state, landing),
    }));
    if (!sounds.length) return;

    const slowed = stretchOf(state);
    const delay = state.ui.animateBoard ? PIECE_TRANSITION * slowed : 0;
    // (while the 3D board may make its move wait: until it says when)
    const held = sceneHoldsSounds();

    if (
      type === "game/INSERT_PLY_INTERACTIVE" &&
      payload &&
      payload.isAlreadyDone
    ) {
      // The move was made by taps, which sounded each piece as it was set
      // down. What is left is what was still in hand: it lands now, on
      // whatever the earlier taps left there. A flattened wall is its own
      // sound, which only the ply knows about.
      const last = sounds[sounds.length - 1];
      const landing =
        last.name === "smash" ? null : landingOf(state, before.hand.pieces);
      player.play([landing || last], { delay, volume, held });
      return;
    }

    player.play(sounds, { delay, gap: DROP_GAP * slowed, volume, held });
  }
};
