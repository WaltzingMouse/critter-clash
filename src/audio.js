// All sound is synthesised here: no files, no network. Every public call is a
// silent no-op until unlock() has run from a user gesture (or if Web Audio is missing).

const MASTER = 0.07;
const SFX = 0.85;
const MUSIC = 0.3;
const DARK = 2400;     // everything above this is rolled off, so nothing hisses or blares
const LEAD = 0.02;     // start a hair late: so a busy frame is unlikely to clip a soft attack

let ctx = null;
let failed = false;
let master, sfxBus, musicBus, noiseBuffer;
let muted = false;
let unlockedAt = -Infinity;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const nowMs = () => (globalThis.performance ? performance.now() : Date.now());
const hidden = () => typeof document !== 'undefined' && !!document.hidden;

function build() {
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) { failed = true; return; }
  let c = null;
  try {
    c = new Ctor();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 10;
    comp.ratio.value = 3;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    comp.connect(c.destination);

    const bus = (level, dest) => {
      const g = c.createGain();
      g.gain.value = level;
      g.connect(dest);
      return g;
    };
    master = bus(muted ? 0 : MASTER, comp);
    const dark = c.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = DARK;
    dark.Q.value = -3; // no bump at the corner
    dark.connect(master);
    sfxBus = bus(SFX, dark);
    musicBus = bus(MUSIC, master);

    noiseBuffer = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', onVisibility);
    }
    ctx = c;
  } catch {
    failed = true;
    try { c?.close?.()?.catch?.(() => {}); } catch { /* nothing left to close */ }
  }
}

function resume() {
  try { ctx.resume()?.catch?.(() => {}); } catch { /* retried on the next gesture */ }
}

// ---------------------------------------------------------------- voices

// A voice owns every node of one sound and disconnects them all once its last source ends.
class Voice {
  constructor(dest, time, pitch = 1, pan = 0) {
    this.time = time;
    this.pitch = pitch;
    this.nodes = [];
    this.live = 0;
    this.out = this.own(ctx.createGain());
    if (pan && ctx.createStereoPanner) {
      const p = this.own(ctx.createStereoPanner());
      p.pan.value = pan;
      this.out.connect(p);
      p.connect(dest);
    } else {
      this.out.connect(dest);
    }
  }

  own(node) { this.nodes.push(node); return node; }

  run(source, from, to, offset) {
    this.live++;
    source.onended = () => { if (--this.live === 0) this.free(); };
    if (offset === undefined) source.start(from); else source.start(from, offset);
    source.stop(to);
  }

  free() {
    for (const n of this.nodes) { try { n.disconnect(); } catch { /* already gone */ } }
    this.nodes.length = 0;
  }

  // Rounded swell to `g`, optional hold, then a tail that eases all the way to true
  // silence before the source stops. No corners and no cut-offs, so nothing pops.
  envelope(t, { dur, g, a = 0.012, hold = 0 }) {
    const amp = this.own(ctx.createGain());
    const n = Math.ceil(dur * 500) + 1; // a point every 2 ms
    const curve = new Float32Array(n);
    for (let i = 0; i < n - 1; i++) {
      const x = (dur * i) / (n - 1);
      const tail = clamp((x - a - hold) / (dur - a - hold), 0, 1);
      curve[i] = x < a
        ? g * (0.5 - 0.5 * Math.cos((Math.PI * x) / a))
        : g * Math.exp(-3 * tail) * (0.5 + 0.5 * Math.cos(Math.PI * tail));
    }
    amp.gain.value = 0;
    amp.gain.setValueCurveAtTime(curve, t, dur);
    amp.connect(this.out);
    return amp;
  }

  // Low-pass Q is in dB: -3 means no resonance, so sweeps never honk.
  filter(t, dur, type, f, f2 = f, q = type === 'lowpass' ? -3 : 0.7) {
    const node = this.own(ctx.createBiquadFilter());
    node.type = type;
    node.Q.value = q;
    node.frequency.setValueAtTime(f, t);
    if (f2 !== f) node.frequency.exponentialRampToValueAtTime(f2, t + dur);
    return node;
  }

  // f may be a number or a list of evenly spaced glide points.
  tone({ at = 0, f, dur, type = 'sine', vib, lp, ...env }) {
    const t = this.time + at;
    const osc = this.own(ctx.createOscillator());
    osc.type = type;
    const [first, ...rest] = [].concat(f).map((x) => x * this.pitch);
    osc.frequency.setValueAtTime(first, t);
    rest.forEach((x, i) => {
      osc.frequency.exponentialRampToValueAtTime(x, t + (dur * (i + 1)) / rest.length);
    });
    let head = osc;
    if (lp) {
      const [a, b] = [].concat(lp);
      head = this.filter(t, dur, 'lowpass', a, b);
      osc.connect(head);
    }
    head.connect(this.envelope(t, { dur, ...env }));
    const end = t + dur + 0.02;
    if (vib) {
      const lfo = this.own(ctx.createOscillator());
      const depth = this.own(ctx.createGain());
      lfo.frequency.value = vib[0];
      depth.gain.value = vib[1] * this.pitch;
      lfo.connect(depth);
      depth.connect(osc.frequency);
      this.run(lfo, t, end);
    }
    this.run(osc, t, end);
  }

  noise({ at = 0, f, dur, type = 'lowpass', q, ...env }) {
    const t = this.time + at;
    const src = this.own(ctx.createBufferSource());
    src.buffer = noiseBuffer;
    src.loop = true;
    const [a, b] = [].concat(f).map((x) => x * this.pitch);
    const filt = this.filter(t, dur, type, a, b, q);
    src.connect(filt);
    filt.connect(this.envelope(t, { dur, ...env, g: (env.g ?? 0.3) * 0.6 }));
    this.run(src, t, t + dur + 0.02, Math.random() * 0.9);
  }

  // Felt mallet: a round note with only a trace of the octave above.
  pluck(f, { at = 0, g = 0.3, dur = 0.4, a = 0.014 } = {}) {
    this.tone({ at, f, g, dur, a });
    this.tone({ at, f: f * 2, g: g * 0.08, dur: dur * 0.5, a });
  }
}

// ---------------------------------------------------------------- effects

// Only sines and dark noise: no buzzy waveforms, no rising runs of notes, no wobble.
// Cues use a few low, warm notes from A major.
const A3 = 220, E4 = 329.6, A4 = 440, CS5 = 554.4, E5 = 659.3;

const SOUNDS = {
  hover: (v) => v.tone({ f: [500, 540], dur: 0.16, a: 0.025, g: 0.2 }),
  pick: (v) => {
    v.pluck(E4, { g: 0.3, dur: 0.24 });
    v.pluck(A4, { at: 0.08, g: 0.26, dur: 0.32 });
  },
  // One warm chord that blooms, with a breath of air.
  go: (v) => {
    v.pluck(A3, { g: 0.16, dur: 0.6, a: 0.025 });
    v.pluck(E4, { at: 0.03, g: 0.24, dur: 0.6, a: 0.03 });
    v.pluck(A4, { at: 0.03, g: 0.16, dur: 0.5, a: 0.035 });
    v.noise({ type: 'bandpass', f: [450, 800], dur: 0.4, a: 0.12, g: 0.24 });
  },
  hop: (v) => v.tone({ f: [240, 330], dur: 0.2, a: 0.025, g: 0.3 }),
  // A breath in.
  windup: (v) => {
    v.noise({ type: 'bandpass', f: [320, 620], dur: 0.42, a: 0.2, hold: 0.06, g: 0.5 });
    v.tone({ f: [190, 250], dur: 0.42, a: 0.16, hold: 0.08, g: 0.16 });
  },
  // Knuckle on a wooden box, through a cushion.
  bonk: (v) => {
    v.tone({ f: [270, 215], dur: 0.2, a: 0.012, g: 0.4 });
    v.tone({ f: [560, 520], dur: 0.09, a: 0.01, g: 0.08 });
    v.noise({ f: 650, dur: 0.09, a: 0.01, g: 0.3 });
  },
  // A rocky fist: a short, solid clunk.
  punch: (v) => {
    v.tone({ f: [230, 150], dur: 0.24, a: 0.008, g: 0.45 });
    v.tone({ f: [410, 340], dur: 0.1, a: 0.006, g: 0.2 });
    v.noise({ f: [900, 350], dur: 0.13, a: 0.006, g: 0.45 });
  },
  // A tiny glassy tick, for standing in Boulder's shards.
  sting: (v) => {
    v.tone({ f: [880, 830], dur: 0.12, a: 0.006, g: 0.16 });
    v.noise({ f: [1400, 700], dur: 0.08, a: 0.005, g: 0.2 });
  },
  // The same knock, deeper and longer.
  bigHit: (v) => {
    v.tone({ f: [130, 88], dur: 0.5, a: 0.016, g: 0.32 });
    v.tone({ f: [250, 180], dur: 0.32, a: 0.014, g: 0.42 });
    v.noise({ f: [750, 220], dur: 0.32, a: 0.014, g: 0.5 });
  },
  // A soft "fwoomp" as it catches, the rush of it leaving, then a few embers crackling after it.
  fire: (v) => {
    v.tone({ f: [175, 78], dur: 0.3, a: 0.014, g: 0.34 });
    v.noise({ f: [1100, 200], dur: 0.3, a: 0.016, g: 0.42 });
    v.noise({ type: 'bandpass', f: [380, 950], dur: 0.46, a: 0.07, g: 0.6 });
    for (let i = 0; i < 5; i++) v.noise({ at: 0.09 + i * 0.065 + rand(0, 0.04), type: 'bandpass', q: 2, f: rand(1300, 2300), dur: 0.035, a: 0.006, g: rand(0.2, 0.42) });
  },
  // A small growl low in the wolf's throat: the fast flutter of the notes is what makes it rough. It stays well under the fireball.
  growl: (v) => {
    v.tone({ f: [96, 124, 104], dur: 0.44, a: 0.05, hold: 0.12, g: 0.3, vib: [29, 24] });
    v.tone({ f: [192, 248, 208], dur: 0.42, a: 0.05, hold: 0.1, g: 0.2, vib: [29, 46] });
    v.noise({ type: 'bandpass', f: [300, 460], dur: 0.42, a: 0.08, hold: 0.06, g: 0.3 });
  },
  // Overlapping soft bumps, so it rolls instead of rattling.
  roll: (v) => {
    for (let i = 0; i < 6; i++) {
      v.tone({ at: i * 0.07, f: [rand(150, 170), 125], dur: 0.14, a: 0.03, g: 0.26 - i * 0.025 });
    }
    v.noise({ f: [380, 240], dur: 0.5, a: 0.08, hold: 0.16, g: 0.45 });
  },
  slide: (v) => {
    v.noise({ type: 'bandpass', f: [420, 900], dur: 0.32, a: 0.07, g: 0.5 });
    v.tone({ f: [250, 190], dur: 0.28, a: 0.05, g: 0.12 });
  },
  chomp: (v) => {
    v.tone({ f: [310, 235], dur: 0.13, a: 0.012, g: 0.3 });
    v.noise({ f: 800, dur: 0.1, a: 0.01, g: 0.4 });
    v.tone({ at: 0.07, f: [190, 150], dur: 0.17, a: 0.016, g: 0.3 });
  },
  dig: (v) => {
    for (let i = 0; i < 4; i++) v.noise({ at: i * 0.07, f: [600, 320], dur: 0.12, a: 0.025, g: 0.42 });
    v.noise({ at: 0.25, f: 240, dur: 0.97, a: 0.14, hold: 0.52, g: 0.5 }); // lasts as long as he's under
    v.tone({ at: 0.25, f: [92, 104], dur: 0.97, a: 0.14, hold: 0.52, g: 0.1 });
  },
  erupt: (v) => {
    v.tone({ f: [135, 175], dur: 0.28, a: 0.02, g: 0.36 });
    v.noise({ f: [850, 240], dur: 0.4, a: 0.02, g: 0.6 });
  },
  dodge: (v) => {
    v.noise({ type: 'bandpass', f: [480, 900], dur: 0.2, a: 0.06, g: 0.5 });
    v.tone({ f: [340, 410], dur: 0.17, a: 0.04, g: 0.08 });
  },
  snackDrop: (v) => {
    v.tone({ f: [520, 390], dur: 0.26, a: 0.05, hold: 0.06, g: 0.14 });
    v.pluck(294, { at: 0.23, g: 0.3, dur: 0.28 });
  },
  snackEat: (v) => {
    for (let i = 0; i < 3; i++) {
      v.tone({ at: i * 0.1, f: [270 - i * 12, 215], dur: 0.12, a: 0.016, g: 0.2 });
      v.noise({ at: i * 0.1, f: 750, dur: 0.09, a: 0.014, g: 0.36 });
    }
    v.pluck(A4, { at: 0.34, g: 0.22, dur: 0.42, a: 0.02 });
  },
  gemDrop: (v) => {
    [E5, CS5, A4].forEach((f, i) => v.pluck(f, { at: i * 0.09, g: 0.16, dur: 0.42, a: 0.018 }));
  },
  // Two notes blooming together, with a little shimmer of air.
  gemTake: (v) => {
    v.pluck(A4, { g: 0.24, dur: 0.6, a: 0.025 });
    v.pluck(E5, { at: 0.05, g: 0.14, dur: 0.58, a: 0.03 });
    v.noise({ type: 'bandpass', f: [700, 1100], dur: 0.45, a: 0.12, g: 0.16 });
  },
  super: (v) => {
    v.noise({ type: 'bandpass', f: [300, 700], dur: 0.45, a: 0.14, g: 0.45 });
    v.tone({ f: [165, 220], dur: 0.45, a: 0.08, g: 0.16 });
    v.pluck(E4, { at: 0.08, g: 0.26, dur: 0.48, a: 0.03 });
  },
  // Two low "mm-mm" pairs.
  danger: (v) => {
    for (const [at, f] of [[0, 330], [0.17, 277], [0.34, 330], [0.51, 277]]) {
      v.pluck(f, { at, g: 0.26, dur: 0.2, a: 0.03 });
    }
  },
  ko: (v) => {
    v.tone({ f: [125, 84], dur: 0.7, a: 0.016, g: 0.3 });
    v.tone({ f: [240, 170], dur: 0.4, a: 0.014, g: 0.42 });
    v.noise({ f: [700, 180], dur: 0.42, a: 0.014, g: 0.5 });
    v.tone({ at: 0.16, f: [390, 230], dur: 0.62, a: 0.08, hold: 0.2, g: 0.12 });
    v.tone({ at: 0.78, f: [200, 150], dur: 0.2, a: 0.018, g: 0.28 });
    v.noise({ at: 0.78, f: 480, dur: 0.12, a: 0.016, g: 0.24 });
  },
  // A contented "mm-hmm": two soft notes over a low, warm one.
  win: (v) => {
    v.pluck(A3, { g: 0.2, dur: 1.1, a: 0.04 });
    v.pluck(E4, { g: 0.24, dur: 0.5, a: 0.025 });
    v.pluck(A4, { at: 0.24, g: 0.22, dur: 0.95, a: 0.035 });
  },
  // Two notes settling downwards, like a small sigh.
  lose: (v) => {
    v.pluck(E4, { g: 0.24, dur: 0.5, a: 0.035 });
    v.tone({ at: 0.28, f: [277, 262], dur: 0.8, a: 0.05, hold: 0.1, g: 0.22 });
    v.tone({ at: 0.28, f: [165, 156], dur: 0.8, a: 0.05, hold: 0.1, g: 0.14 });
  },
};

// Jingles stay close to pitch; everything else wobbles a little so repeats don't grate.
const WOBBLE = { pick: 0.012, go: 0.006, win: 0.003, danger: 0.01 };
// Evens the sounds out by measured loudness, so none sticks out above the rest.
const LEVEL = {
  hover: 0.61, pick: 0.79, go: 0.65, hop: 0.71, windup: 1.23, bonk: 0.83, punch: 0.85, sting: 0.8, bigHit: 0.78, fire: 0.93, growl: 0.36,
  roll: 0.82, slide: 1.42, chomp: 0.75, dig: 1.84, erupt: 0.76, dodge: 1.73, snackDrop: 0.84, snackEat: 0.99,
  gemDrop: 0.82, gemTake: 0.73, super: 0.88, danger: 0.99, ko: 0.76, win: 0.86, lose: 0.86,
};
const DUCK = { ko: 0.9, win: 1.2, lose: 1.1 };
const REPEAT_MS = 90;
const MAX_VOICES = 8;
const lastPlayed = new Map();
const current = new Map(); // the newest copy of each sound
let activeSfx = 0;

class SfxVoice extends Voice {
  constructor(...args) { super(...args); activeSfx++; }
  free() {
    if (this.nodes.length) activeSfx--;
    super.free();
  }
}

function play(name, opts) {
  if (!ctx || muted || !Object.hasOwn(SOUNDS, name)) return;
  const ms = nowMs();
  // Allow the click that unlocked us to be heard while resume() is still pending, but
  // never queue sounds on a suspended context: they would all go off at once later.
  if (ctx.state !== 'running' && ms - unlockedAt > 300) return;
  if (ms - (lastPlayed.get(name) ?? -Infinity) < REPEAT_MS || activeSfx >= MAX_VOICES) return;
  lastPlayed.set(name, ms);

  const pan = clamp(Number(opts?.pan) || 0, -1, 1);
  const wobble = WOBBLE[name] ?? 0.05;
  const pitch = clamp(Number(opts?.pitch) || 1, 0.25, 4) * rand(1 - wobble, 1 + wobble);
  let voice = null;
  try {
    voice = new SfxVoice(sfxBus, ctx.currentTime + LEAD, pitch, pan);
    // Sounds that land together share the room instead of piling up, and a repeat
    // eases its earlier copy out.
    voice.out.gain.value = (LEVEL[name] ?? 1) / Math.sqrt(activeSfx);
    current.get(name)?.out.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
    SOUNDS[name](voice);
    current.set(name, voice);
    if (DUCK[name]) duck(DUCK[name]);
  } catch {
    voice?.free();
  }
}

function duck(seconds) {
  const t = ctx.currentTime;
  const g = musicBus.gain;
  g.cancelScheduledValues(t);
  g.setTargetAtTime(MUSIC * 0.25, t, 0.04);
  g.setTargetAtTime(MUSIC, t + seconds, 0.25);
}

// ---------------------------------------------------------------- music

const STEPS = 8; // eighth notes per bar
const LOOKAHEAD = 0.2;
const TICK_MS = 25;
const TRANSPOSE = -3; // written in C, sounds in A: warmer on small speakers

const MODES = {
  menu: { bpm: 104, swing: 0.2 },
  fight: { bpm: 138, swing: 0.12 },
};

// [chord, melody in eighths]
const TUNE = [
  ['C', 'E5 . G5 . C6 . G5 E5'],
  ['Am', 'A5 . E5 . C5 . E5 .'],
  ['F', 'F5 . A5 . C6 A5 . F5'],
  ['G', 'G5 . D5 . B4 . D5 .'],
  ['C', 'E5 . G5 . C6 . D6 C6'],
  ['Am', 'A5 . C6 . E5 . . .'],
  ['Dm', 'D5 F5 . A5 . F5 D5 .'],
  ['G', 'G5 . B5 . G5 . . .'],
  ['F', 'A5 . A5 C6 . A5 F5 .'],
  ['G', 'B5 . B5 D6 . B5 G5 .'],
  ['Em', 'G5 . E5 . B5 . G5 .'],
  ['Am', 'A5 . C6 . A5 E5 . .'],
  ['F', 'F5 . A5 . C6 . A5 .'],
  ['G', 'G5 . B5 . D6 . B5 .'],
  ['C', 'C6 . G5 . E5 . C5 .'],
  ['G', 'D5 . G5 . B4 . D5 .'],
];

// Bass root and fifth, then the off-beat chord notes.
const CHORDS = {
  C: ['C3', 'G2', 'E4', 'G4'],
  Am: ['A2', 'E3', 'E4', 'A4'],
  F: ['F2', 'C3', 'F4', 'A4'],
  G: ['G2', 'D3', 'D4', 'G4'],
  Dm: ['D3', 'A2', 'F4', 'A4'],
  Em: ['E3', 'B2', 'E4', 'G4'],
};

const SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const hz = (note) => {
  const midi = SEMITONE[note[0]] + 12 * (Number(note[1]) + 1) + TRANSPOSE;
  return 440 * 2 ** ((midi - 69) / 12);
};
const SCORE = TUNE.map(([chord, line]) => ({
  chord: CHORDS[chord].map(hz),
  melody: line.split(' ').map((n) => (n === '.' ? 0 : hz(n))),
}));

let wanted = 'off';
let deck = null;    // the loop being heard
let leaving = null; // the previous loop while it fades out: never more than one
let timer = null;

function fadeLevel(d, t) {
  const { from, to, t0, dur } = d.fade;
  return from + (to - from) * clamp((t - t0) / dur, 0, 1);
}

function fade(d, to, t, dur) {
  const from = d.fade ? fadeLevel(d, t) : 0;
  d.fade = { from, to, t0: t, dur };
  d.gain.gain.cancelScheduledValues(t);
  d.gain.gain.setValueAtTime(from, t);
  d.gain.gain.linearRampToValueAtTime(to, t + dur);
}

function dropLeaving() {
  leaving?.gain.disconnect();
  leaving = null;
}

function switchDeck(now) {
  if ((deck?.mode ?? 'off') === wanted) return;
  if (deck) {
    dropLeaving();
    leaving = deck;
    leaving.until = now + 0.5;
    fade(leaving, 0, now, 0.5);
    deck = null;
  }
  if (wanted !== 'off') {
    const start = now + (leaving ? 0.2 : 0.06);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(musicBus);
    deck = { mode: wanted, gain, step: 0, next: start, until: Infinity, fade: null };
    fade(deck, 1, now, leaving ? 0.6 : 0.25);
  }
}

function playStep(d, time) {
  const bar = SCORE[Math.floor(d.step / STEPS) % SCORE.length];
  const s = d.step % STEPS;
  const fight = d.mode === 'fight';
  const v = new Voice(d.gain, time);
  try {
    const [root, fifth, lo, hi] = bar.chord;
    if (bar.melody[s]) {
      v.pluck(bar.melody[s], { g: rand(0.27, 0.32) * (s % 4 ? 0.88 : 1), dur: fight ? 0.38 : 0.55 });
    }
    if (s % 4 === 0) {
      v.tone({ type: 'triangle', f: s ? fifth : root, dur: fight ? 0.26 : 0.4, a: 0.012, g: 0.34, lp: 420 });
    }
    if (s % 4 === 2) {
      v.pluck(lo, { g: 0.11, dur: 0.22 });
      v.pluck(hi, { g: 0.1, dur: 0.22 });
    }
    if (fight) {
      if (s % 4 === 0) v.tone({ f: [130, 52], dur: 0.14, a: 0.002, g: 0.4 });
      if (s === 3 || s === 6) v.tone({ f: [800, 700], dur: 0.05, a: 0.001, g: 0.1 });
      v.noise({ type: 'bandpass', f: 3800, dur: 0.045, a: 0.004, g: s % 2 ? 0.13 : 0.07 });
      if (s % 2) v.pluck(s % 4 === 1 ? hi : lo, { g: 0.07, dur: 0.16 });
    }
    if (!v.live) v.free();
  } catch {
    v.free();
  }
}

function schedule(d, now) {
  // After a hidden tab or a long stall, carry on from the same beat rather than
  // rushing through everything that was missed.
  if (d.next < now) d.next = now + 0.05;
  const { bpm, swing } = MODES[d.mode];
  const len = 30 / bpm;
  while (d.next < now + LOOKAHEAD && d.next < d.until) {
    if (!muted) playStep(d, d.next + (d.step % 2 ? swing * len : 0));
    d.next += len;
    d.step = (d.step + 1) % (SCORE.length * STEPS);
  }
}

function tick() {
  if (!ctx || hidden() || ctx.state !== 'running') return;
  try {
    const now = ctx.currentTime;
    if (leaving && now >= leaving.until) dropLeaving();
    switchDeck(now);
    if (leaving) schedule(leaving, now);
    if (deck) schedule(deck, now);
    if (!deck && !leaving && wanted === 'off') stopTimer();
  } catch { /* a missed beat is better than a crashed game */ }
}

function stopTimer() {
  clearInterval(timer);
  timer = null;
}

function wakeMusic() {
  if (!ctx || hidden() || (wanted === 'off' && !deck && !leaving)) return;
  timer ??= setInterval(tick, TICK_MS);
  tick();
}

function onVisibility() {
  if (hidden()) {
    stopTimer();
  } else {
    if (ctx.state !== 'running') resume();
    wakeMusic();
  }
}

// ---------------------------------------------------------------- public

export const audio = {
  unlock() {
    if (!ctx && !failed) build();
    if (!ctx) return;
    if (ctx.state !== 'running') {
      unlockedAt = nowMs();
      resume();
    }
    wakeMusic();
  },

  play,

  music(mode) {
    if (mode !== 'off' && !Object.hasOwn(MODES, mode)) return;
    wanted = mode;
    wakeMusic();
  },

  setMuted(value) {
    muted = !!value;
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setTargetAtTime(muted ? 0 : MASTER, t, 0.02);
    } catch { /* stays at its previous level */ }
  },

  get muted() { return muted; },
};
