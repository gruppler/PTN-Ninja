<template>
  <div
    class="sound-tuning"
    :class="{ moved: Boolean(position) }"
    :style="placed"
    @click.stop
  >
    <div class="sound-tuning-head" title="Drag to move">
      <button
        type="button"
        class="sound-tuning-toggle"
        :aria-expanded="String(open)"
        @click="toggleOpen"
      >
        {{ open ? "▾" : "▸" }} Piece sounds
      </button>
      <button
        v-if="position"
        type="button"
        class="sound-tuning-dock"
        title="Back to the corner"
        @click="dock"
      >
        Dock
      </button>
    </div>
    <div v-show="open" class="sound-tuning-body">
      <div class="sound-tuning-note">
        Auditions play even with Sound off, at the app's volume ({{
          volumePercent
        }}%).
      </div>

      <div class="sound-tuning-section">All materials</div>
      <div
        v-for="field in masters"
        :key="'master-' + field.key"
        class="sound-tuning-row"
        :class="{ changed: master[field.key] !== field.none }"
        :data-key="'master-' + field.key"
      >
        <span class="sound-tuning-label">{{ field.label }}</span>
        <input
          type="range"
          :min="field.min"
          :max="field.max"
          :step="field.step"
          :value="master[field.key]"
          @input="setMaster(field, $event.target.value)"
        />
        <input
          type="number"
          :name="'master' + capital(field.key)"
          :min="field.min"
          :max="field.max"
          :step="field.step"
          :value="master[field.key]"
          @input="setMaster(field, $event.target.value)"
          @change="$forceUpdate()"
        />
        <span class="sound-tuning-default">{{ field.none }}</span>
        <button
          type="button"
          class="reset"
          title="Reset"
          @click="setMaster(field, field.none)"
        >
          ↺
        </button>
      </div>

      <div class="sound-tuning-section">
        <select name="material" :value="selected" @change="select">
          <option v-for="name in materialNames" :key="name" :value="name">
            {{ name }}{{ isChanged(name) ? " *" : "" }}
          </option>
        </select>
        <button
          type="button"
          class="reset-material"
          @click="resetMaterial(selected)"
        >
          Reset {{ selected }}
        </button>
      </div>
      <div
        v-for="field in fields"
        :key="field.key"
        class="sound-tuning-row"
        :class="{
          changed: numberOf(selected, field) !== codeOf(selected, field),
        }"
        :data-key="field.key"
      >
        <span class="sound-tuning-label">{{ field.label }}</span>
        <input
          type="range"
          :min="field.min"
          :max="field.max"
          :step="field.step"
          :value="numberOf(selected, field)"
          @input="setNumber(field, $event.target.value)"
        />
        <input
          type="number"
          :name="field.key"
          :min="field.min"
          :max="field.max"
          :step="field.step"
          :value="numberOf(selected, field)"
          @input="setNumber(field, $event.target.value)"
          @change="$forceUpdate()"
        />
        <span class="sound-tuning-default" title="The code's value">{{
          codeOf(selected, field)
        }}</span>
        <button
          type="button"
          class="reset"
          title="Reset"
          @click="setNumber(field, codeOf(selected, field))"
        >
          ↺
        </button>
      </div>

      <div class="sound-tuning-section">Audition {{ selected }}</div>
      <div class="sound-tuning-sounds">
        <button
          v-for="name in soundNames"
          :key="name"
          type="button"
          :data-sound="name"
          @click="audition([name])"
        >
          {{ name }}
        </button>
      </div>
      <div class="sound-tuning-sounds">
        <button type="button" class="play-all" @click="audition(soundNames)">
          Play all in turn
        </button>
        <button
          type="button"
          class="compare"
          title="The code's numbers, then the panel's, with one seed"
          @click="compare"
        >
          A/B {{ lastSound }}
        </button>
        <label class="sound-tuning-check">
          <input type="checkbox" name="sameSeed" v-model="sameSeed" />
          Same seed
        </label>
      </div>
      <label class="sound-tuning-check">
        <input
          type="checkbox"
          name="forAll"
          :checked="forAll"
          @change="setForAll($event.target.checked)"
        />
        Use {{ selected }} for every piece
      </label>

      <div class="sound-tuning-actions">
        <button type="button" class="reset-all" @click="resetAll">
          Reset all
        </button>
        <button type="button" class="copy" @click="copy">
          {{ copied ? "Copied" : "Copy" }}
        </button>
      </div>
      <textarea
        v-if="copiedText"
        class="copied-text"
        rows="8"
        wrap="off"
        readonly
        :value="copiedText"
      />
    </div>
  </div>
</template>

<script>
// The developer's panel for tuning the piece sounds by ear, to find good
// numbers for clack.js's MATERIALS; not a user setting. Shown only with
// `?tunesound` in the URL or `tunesound` in localStorage (sound/tuning.js),
// over every board view. Its English labels are for the developer only, so
// they are not i18n strings.
import { MATERIALS, SOUNDS } from "../../sound/clack";
import { player } from "../../sound/player";
import {
  FIELDS,
  MASTERS,
  applySoundTuning,
  storeSoundTuning,
  storedSoundTuning,
  tunedMaterials,
} from "../../sound/tuning";
import { gainOf } from "../../boot/sound";

// How long the sliders must rest before the sounds made ahead are made again
const REMAKE_WAIT = 400;
// Seconds between the sounds of "Play all" and of A/B
const GAP = 0.45;

// What the panel keeps from the board: a press, a wheel or a menu inside it,
// stopped at the window before the board's listeners. Keys are kept only
// while one of its fields has them (see blockKey).
const BLOCKED = [
  "pointerdown",
  "mousedown",
  "auxclick",
  "touchstart",
  "touchmove",
  "wheel",
  "contextmenu",
  "gesturestart",
];
const FIELD_TAGS = ["INPUT", "SELECT", "TEXTAREA"];

// The decimals a step needs
const decimals = (step) => (String(step).split(".")[1] || "").length;
const round = (value, step) => +Number(value).toFixed(decimals(step));

// A number as prettier writes it in clack.js
const literal = (value) => String(+value.toFixed(4) || 0);

export default {
  name: "SoundTuning",
  data() {
    const saved = storedSoundTuning();
    const master = {};
    MASTERS.forEach((field) => {
      master[field.key] =
        saved.master[field.key] === undefined
          ? field.none
          : saved.master[field.key];
    });
    return {
      open: saved.open,
      position: saved.position,
      materials: saved.materials,
      master,
      selected: saved.selected,
      forAll: saved.forAll,
      sameSeed: false,
      seed: 1,
      lastSound: "flat",
      copied: false,
      copiedText: "",
      fields: FIELDS,
      masters: MASTERS,
      materialNames: Object.keys(MATERIALS),
      soundNames: Object.keys(SOUNDS),
    };
  },
  computed: {
    volumePercent() {
      return Math.round(gainOf(this.$store.state.ui.soundVolume) * 100);
    },
    placed() {
      return this.position
        ? { left: this.position.left + "px", top: this.position.top + "px" }
        : null;
    },
  },
  created() {
    // boot/sound.js applied the saved values; the panel's own may be newer
    applySoundTuning(this.values());
    if (this.forAll) player.prime(this.selected);
  },
  mounted() {
    this.block = (event) => {
      if (!this.$el.contains(event.target)) return;
      event.stopPropagation();
      if (event.type === "pointerdown") this.startDrag(event);
    };
    this.blockKey = (event) => {
      if (
        this.$el.contains(event.target) &&
        FIELD_TAGS.includes(event.target.tagName)
      ) {
        event.stopPropagation();
      }
    };
    BLOCKED.forEach((type) =>
      window.addEventListener(type, this.block, { capture: true })
    );
    window.addEventListener("keydown", this.blockKey, { capture: true });
  },
  beforeDestroy() {
    BLOCKED.forEach((type) =>
      window.removeEventListener(type, this.block, { capture: true })
    );
    window.removeEventListener("keydown", this.blockKey, { capture: true });
    this.stopDrag();
    clearTimeout(this.remakeTimer);
  },
  methods: {
    capital: (word) => word[0].toUpperCase() + word.slice(1),
    // A material's number in the code (MATERIALS), or what its absence means
    codeOf(name, field) {
      const value = MATERIALS[name][field.key];
      return value === undefined ? field.none : value;
    },
    // A material's number as the panel has it, before the masters
    numberOf(name, field) {
      const own = this.materials[name];
      return own && own[field.key] !== undefined
        ? own[field.key]
        : this.codeOf(name, field);
    },
    isChanged(name) {
      return this.fields.some(
        (field) => this.numberOf(name, field) !== this.codeOf(name, field)
      );
    },
    // What is kept: only what differs from the code
    values() {
      const materials = {};
      this.materialNames.forEach((name) => {
        const own = {};
        this.fields.forEach((field) => {
          const value = this.numberOf(name, field);
          if (value !== this.codeOf(name, field)) own[field.key] = value;
        });
        if (Object.keys(own).length) materials[name] = own;
      });
      const master = {};
      this.masters.forEach((field) => {
        if (this.master[field.key] !== field.none) {
          master[field.key] = this.master[field.key];
        }
      });
      return {
        materials,
        master,
        selected: this.selected,
        forAll: this.forAll,
        open: this.open,
        position: this.position,
      };
    },
    save() {
      storeSoundTuning(this.values());
    },
    // The sounds of `names` (all when null) take the panel's numbers now; the
    // ones made ahead are dropped, and made again once the sliders rest
    retune(names) {
      const values = this.values();
      applySoundTuning(values);
      storeSoundTuning(values);
      player.forget(names, { wait: REMAKE_WAIT });
    },
    setNumber(field, raw) {
      const value = Number(raw);
      if (raw === "" || !Number.isFinite(value)) return;
      const next = round(
        Math.min(field.max, Math.max(field.min, value)),
        field.step
      );
      const name = this.selected;
      const own = { ...(this.materials[name] || {}) };
      if (next === this.codeOf(name, field)) {
        delete own[field.key];
      } else {
        own[field.key] = next;
      }
      const materials = { ...this.materials };
      if (Object.keys(own).length) {
        materials[name] = own;
      } else {
        delete materials[name];
      }
      this.materials = materials;
      this.retune([name]);
    },
    setMaster(field, raw) {
      const value = Number(raw);
      if (raw === "" || !Number.isFinite(value)) return;
      this.master = {
        ...this.master,
        [field.key]: round(
          Math.min(field.max, Math.max(field.min, value)),
          field.step
        ),
      };
      this.retune(null);
    },
    resetMaterial(name) {
      const materials = { ...this.materials };
      delete materials[name];
      this.materials = materials;
      this.retune([name]);
    },
    resetAll() {
      this.materials = {};
      const master = {};
      this.masters.forEach((field) => (master[field.key] = field.none));
      this.master = master;
      this.copiedText = "";
      this.retune(null);
    },
    select(event) {
      this.selected = event.target.value;
      this.setForAll(this.forAll);
    },
    setForAll(on) {
      this.forAll = on;
      const values = this.values();
      applySoundTuning(values);
      storeSoundTuning(values);
      if (on) player.prime(this.selected);
    },
    toggleOpen() {
      this.open = !this.open;
      this.save();
    },
    volume() {
      return gainOf(this.$store.state.ui.soundVolume);
    },
    nextSeed() {
      if (!this.sameSeed) {
        this.seed = 1 + Math.floor(Math.random() * 1e6);
      }
      return this.seed;
    },
    // Each of `names` in the selected material with the panel's numbers, in
    // turn, made in the sound worker as soon as it can
    audition(names) {
      const seed = this.nextSeed();
      this.lastSound = names[names.length - 1];
      player.playSounds(
        names.map((name) => ({
          name,
          options: { seed, material: this.selected },
        })),
        { gap: GAP, volume: this.volume() }
      );
    },
    // The last sound auditioned, with the code's numbers and then the
    // panel's, from one seed
    compare() {
      const seed = this.nextSeed();
      const material = this.selected;
      const name = this.lastSound;
      player.playSounds(
        [
          { name, options: { seed, material, numbers: MATERIALS[material] } },
          { name, options: { seed, material } },
        ],
        { gap: GAP * 2, volume: this.volume() }
      );
    },
    // MATERIALS as clack.js would have it, the masters folded in
    materialsText() {
      const tuned = tunedMaterials(this.values());
      const lines = this.materialNames.map((name) => {
        const numbers = tuned[name];
        const parts = this.fields
          .filter(
            (field) =>
              field.key !== "level" ||
              (numbers.level !== undefined && numbers.level !== 0)
          )
          .map((field) => {
            const value =
              numbers[field.key] === undefined
                ? field.none
                : numbers[field.key];
            return `${field.key}: ${literal(value)}`;
          });
        const line = `  ${name}: { ${parts.join(", ")} },`;
        return line.length <= 80
          ? line
          : `  ${name}: {\n${parts.map((p) => `    ${p},`).join("\n")}\n  },`;
      });
      const pitch = this.master.pitch;
      const tilt = this.master.tilt;
      const note =
        pitch === 1 && tilt === 0
          ? "// From the sound tuning panel (no master changes)"
          : `// From the sound tuning panel, with the masters folded in (pitch x${literal(
              pitch
            )}, tilt ${tilt < 0 ? "" : "+"}${literal(tilt)} dB/octave)`;
      return `${note}\nexport const MATERIALS = {\n${lines.join("\n")}\n};\n`;
    },
    async copy() {
      this.copiedText = this.materialsText();
      try {
        await navigator.clipboard.writeText(this.copiedText);
        this.copied = true;
        setTimeout(() => (this.copied = false), 1500);
      } catch (error) {
        // The text area shows it to copy by hand
      }
    },
    // Dragging by the head moves the panel within the board's space
    startDrag(event) {
      const head = this.$el.querySelector(".sound-tuning-head");
      if (
        event.button !== 0 ||
        !head.contains(event.target) ||
        event.target.closest("button")
      ) {
        return;
      }
      const parent = this.$el.offsetParent || this.$el.parentNode;
      const from = {
        x: event.clientX,
        y: event.clientY,
        left: this.$el.offsetLeft,
        top: this.$el.offsetTop,
      };
      this.onDrag = (move) => {
        const maxLeft = parent.clientWidth - this.$el.offsetWidth;
        const maxTop = parent.clientHeight - 24;
        this.position = {
          left: Math.max(
            0,
            Math.min(maxLeft, from.left + move.clientX - from.x)
          ),
          top: Math.max(0, Math.min(maxTop, from.top + move.clientY - from.y)),
        };
      };
      this.onDrop = () => {
        this.stopDrag();
        this.save();
      };
      window.addEventListener("pointermove", this.onDrag);
      window.addEventListener("pointerup", this.onDrop);
    },
    stopDrag() {
      if (this.onDrag) {
        window.removeEventListener("pointermove", this.onDrag);
        window.removeEventListener("pointerup", this.onDrop);
        this.onDrag = null;
        this.onDrop = null;
      }
    },
    dock() {
      this.position = null;
      this.save();
    },
  },
};
</script>

<style lang="scss">
.sound-tuning {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 3;
  max-width: calc(100% - 16px);
  max-height: calc(100% - 16px);
  overflow: auto;
  padding: 4px 8px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.75);
  color: #fff;
  font: 12px/1.4 sans-serif;
  pointer-events: auto;
  &.moved {
    right: auto;
  }
  button,
  select {
    font: inherit;
    color: inherit;
    background: rgba(255, 255, 255, 0.15);
    border: 0;
    border-radius: 3px;
    padding: 2px 8px;
    cursor: pointer;
  }
  option {
    color: #000;
  }
  .sound-tuning-head {
    display: flex;
    justify-content: space-between;
    gap: 6px;
    cursor: move;
    user-select: none;
    touch-action: none;
  }
  .sound-tuning-toggle {
    background: none;
    padding: 2px 0;
  }
  .sound-tuning-note {
    color: #bbb;
    padding: 2px 0;
  }
  .sound-tuning-section {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 6px 0 2px;
    font-weight: bold;
  }
  .sound-tuning-row {
    display: grid;
    grid-template-columns: 9em 8em 4.5em 2.5em 2em;
    align-items: center;
    gap: 6px;
    input[type="number"] {
      width: 100%;
      font: inherit;
    }
    &.changed .sound-tuning-label {
      color: #ffd54f;
    }
    &.changed .sound-tuning-label::after {
      content: " *";
    }
  }
  .sound-tuning-default {
    text-align: right;
    color: #999;
    font-variant-numeric: tabular-nums;
  }
  .reset {
    padding: 0 4px;
  }
  .sound-tuning-sounds {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 2px 0;
    max-width: 30em;
  }
  .sound-tuning-check {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 0 0;
  }
  .sound-tuning-actions {
    display: flex;
    gap: 6px;
    justify-content: flex-end;
    padding: 4px 0;
  }
  .copied-text {
    display: block;
    width: 100%;
    font: 11px/1.3 monospace;
  }
}
</style>
