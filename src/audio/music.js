// The score: adaptive music, synthesised in WebAudio (no recordings), that plays to the ship.
//
// Each frame the sound reads the ship (snapshot) and the score picks a state from it
// (musicState) and how hard to play it (intensity):
//   menu      - the title and the briefings: the theme of the ship on the table, quietly
//   calm      - a dark pad and, now and then, a lone motif: the squad is alone
//   aftermath - the fight is over: the drums drop out, the heart slows, a phrase settles
//   tense     - a heartbeat and a grinding minor second: something is awake, or the ship is listening
//   combat    - drums, a bass ostinato and brass stabs: hostiles within reach, or rounds going out
//   boss      - the same at a run, with war drums and a choir: the queen or her guard is up - and
//               it climbs through three phases (bossPhase) as the boss weakens
//   won       - the drums stop, the chords lift to the major and hold
//   lost      - the sound sinks, the heart slows and stops
// Every hull class has a theme (THEMES): its key, its pulse, the voice of its motif, its drums
// and its colour, so a liner and a barge never sound alike - and the briefing plays the theme
// of the ship on the table. The layers (pad, pulse, drums, bass, stab, motif, cluster, choir,
// breath, cue) are always there; a state sets each one's level and the ramps take care of the
// transition, while the patterns and the tempo change on the next beat. The breath is the
// nest's: it rises as the squad nears sleepers (snapshot nest, nestK). Cues (cue) are one-shot
// stingers on the big moments, quantised to the grid so they land in the groove; duck() dips
// the whole score under a blast. Notes are scheduled a little ahead of the clock (scheduleUntil)
// so the game's frame rate never reaches the groove. The patterns are a pure function of the
// bar number, so the score is testable without an AudioContext and the sim's rng never hears
// it. Score works on an OfflineAudioContext too (tools/dev/score-render.mjs).
import { parseSeed } from '../gen/classes.js';

export const MUSIC = {
  ROOT: 73.42,          // D2: the hauler's key is D minor (a theme transposes from here); the sub plays an octave under it
  NEAR: 32,             // m: an awake hostile this close is tension
  FIGHT: 16,            // m: this close is combat
  HOLD: 7,              // s: combat holds this long after the last shot or strike
  AFTER: 12,            // s: the aftermath after that, if nothing is awake
  WAKE: 12,             // s: tension holds this long after something wakes
  HEAT: 90,             // director heat (config HORDE: a horde rolls past 175) at which the ship is listening
  NEST: 14,             // m: sleepers this close breathe in the walls (the breath layer), louder the closer
  PHASES: [0.5, 0.25],  // the boss's hp fractions at which its music climbs a phase
  LOOK: 0.5,            // s: notes are scheduled this far ahead
  LEVEL: 0.6,           // the score's bus under the effects
  BPM: { off: 72, menu: 60, calm: 66, aftermath: 60, tense: 80, combat: 132, boss: 144, won: 72, lost: 56 },
  RAMP: { in: 0.6, out: 1.4, drop: 0.35, cut: 0.15 }, // s: time constants for a layer coming in, going out, dropping out of a fight, stopping dead
};

export const STATES = ['off', 'menu', 'calm', 'aftermath', 'tense', 'combat', 'boss', 'won', 'lost'];
export const LAYERS = ['pad', 'pulse', 'drums', 'bass', 'stab', 'motif', 'cluster', 'choir', 'breath', 'cue'];

// Each state's level per layer (0 = silent). `k` layers scale with the intensity. The breath
// follows the nest (BREATH), the cues play at a fixed level: neither is written here.
export const LEVELS = {
  off: {},
  menu: { pad: 0.4, motif: 0.3 },
  calm: { pad: 0.5, motif: 0.4 },
  aftermath: { pad: 0.5, pulse: 0.3, motif: 0.45 },
  tense: { pad: 0.55, pulse: 0.55, cluster: 0.5, motif: 0.25 },
  combat: { pad: 0.45, pulse: 0.5, drums: 0.7, bass: 0.6, stab: 0.5 },
  boss: { pad: 0.6, pulse: 0.6, drums: 0.8, bass: 0.7, stab: 0.6, choir: 0.5, cluster: 0.3 },
  won: { pad: 0.7, choir: 0.45, motif: 0.3 },
  lost: { pad: 0.5, cluster: 0.35, pulse: 0.4 },
};
const SCALED = new Set(['drums', 'bass', 'stab', 'cluster', 'pulse']);
/** The breath's level per state, at a nest (nestK 1); silent in a fight, where nobody would hear it. */
export const BREATH = { calm: 0.6, aftermath: 0.5, tense: 0.4 };

// Chords as semitones from the root, with how many bars each holds; a progression loops.
export const CHORDS = {
  off: [[[0, 3, 7], 4]],
  menu: [[[0, 3, 7], 4], [[-7, -4, 0], 4], [[-4, 0, 3], 4], [[-5, -2, 2], 4]],              // i iv VI v
  calm: [[[0, 3, 7], 4], [[-4, 0, 3], 4], [[-7, -4, 0], 2], [[0, 3, 7], 2]],             // i VI iv i
  aftermath: [[[0, 5, 7], 2], [[0, 3, 7], 2], [[-4, 0, 3], 2], [[-7, -4, 0], 2]],        // sus4 settling onto i, then VI iv
  tense: [[[0, 3, 7], 2], [[1, 5, 8], 2], [[0, 3, 7], 2], [[-5, -2, 2], 2]],             // i bII i v
  combat: [[[0, 3, 7], 2], [[0, 3, 7], 2], [[-4, 0, 3], 2], [[1, 5, 8], 2]],             // i i VI bII
  boss: [[[0, 3, 7], 1], [[1, 5, 8], 1], [[0, 3, 7], 1], [[-2, 2, 5], 1]],              // i bII i bVII (Phrygian)
  won: [[[-4, 0, 3], 2], [[-7, -4, 0], 2], [[0, 4, 7], 4]],                             // VI iv I (the major, at last)
  lost: [[[-7, -4, 0], 2], [[0, 3, 7], 2], [[-2, 0, 7], 4]],                            // iv i, then a bare fifth sinking
};

export const PULSES = ['heart', 'tick', 'thud', 'hammer'];
export const VOICES = ['sine', 'glass', 'horn', 'flute', 'bell'];
export const DEFAULT_THEME = 'freighter';

/**
 * A theme per hull class (gen/classes.js): the hauler's D minor is the score as written, and
 * the others transpose and recolour it.
 *   root     semitones from D: the key
 *   pulse    the tense heartbeat: a heart, a clock's tick, a station's mechanical thud, the barge's hammer
 *   voice    the lone motif's voice
 *   hat      Hz: the hi-hat's colour
 *   delay    s: the motif's delay
 *   spread   cents: the pad's detune (wider is lusher)
 *   bpm      added to every state's tempo
 *   swing    0..1: how late the off-beat sixteenths fall
 *   cluster  semitones: the grinding interval (a minor second; a major second is colder, a tritone meaner)
 *   lift     the iv chord becomes IV (Dorian: a faded grandeur)
 *   martial  snares on every beat and a drag into it (the warship's drums)
 *   heavy    toms under the kicks (the barge's drums)
 *   pool     the motif's notes (semitones above the chord root) when calm and when tense
 */
export const THEMES = {
  freighter: { label: 'The hauler', root: 0, pulse: 'heart', voice: 'sine', hat: 6500, delay: 0.42, spread: 6, bpm: 0, swing: 0, cluster: 1, lift: false, martial: false, heavy: false,
    pool: { calm: [12, 15, 19, 22, 24, 27], tense: [12, 13, 15, 18, 19, 25] } },
  corvette: { label: 'The warship', root: 2, pulse: 'heart', voice: 'horn', hat: 7000, delay: 0.36, spread: 5, bpm: 6, swing: 0, cluster: 1, lift: false, martial: true, heavy: false,
    pool: { calm: [12, 15, 19, 24, 27, 31], tense: [12, 13, 15, 19, 20, 24] } },
  liner: { label: 'The liner', root: -1, pulse: 'heart', voice: 'flute', hat: 6000, delay: 0.5, spread: 10, bpm: -4, swing: 0.14, cluster: 1, lift: true, martial: false, heavy: false,
    pool: { calm: [12, 14, 15, 19, 21, 24], tense: [12, 14, 15, 18, 21, 25] } },
  research: { label: 'The lab', root: 4, pulse: 'tick', voice: 'glass', hat: 9000, delay: 0.6, spread: 3, bpm: 0, swing: 0, cluster: 2, lift: false, martial: false, heavy: false,
    pool: { calm: [12, 14, 18, 20, 24, 26], tense: [12, 14, 18, 20, 25, 26] } },
  station: { label: 'The station', root: 5, pulse: 'thud', voice: 'bell', hat: 4500, delay: 0.33, spread: 7, bpm: 2, swing: 0, cluster: 6, lift: false, martial: false, heavy: false,
    pool: { calm: [12, 13, 17, 18, 22, 24], tense: [12, 13, 17, 18, 22, 25] } },
  barge: { label: 'The barge', root: -3, pulse: 'hammer', voice: 'sine', hat: 5200, delay: 0.42, spread: 8, bpm: -6, swing: 0, cluster: 1, lift: false, martial: false, heavy: true,
    pool: { calm: [12, 13, 15, 19, 20, 24], tense: [12, 13, 15, 18, 20, 25] } },
};

/**
 * The cues: one-shot stingers on the big moments (Score.cue). `grid` quantises the hit to the
 * next 1/grid of a beat so it lands in the groove; 0 plays it the moment it happens.
 */
export const CUES = {
  clear: { grid: 2, text: 'the ship is clear: the major chord swells, the motif climbs it' },
  down: { grid: 0, text: 'a marine down: a falling tone and a dull hit, the score ducks' },
  died: { grid: 0, text: 'a marine killed: a toll, the pad closes for a breath' },
  wave: { grid: 1, text: 'the horde arrives: the drop' },
  find: { grid: 4, text: 'salvage, a relic, a weapon: a glimmer up the chord' },
  uplink: { grid: 2, text: 'nav-lock secured: the fifth to the octave' },
  rescue: { grid: 2, text: 'a survivor aboard: a warm swell' },
  breaking: { grid: 0, text: 'morale breaking: the cluster surges' },
  rally: { grid: 2, text: 'the squad rallies: a bright turn' },
  revive: { grid: 2, text: 'a marine up again: two rising notes' },
  reactor: { grid: 0, text: 'the reactor goes: the biggest hit, everything ducks' },
  boss: { grid: 1, text: 'the boss shows: a tom roll into a brass hit (on entering the boss state)' },
};

/** A small hash for the patterns: the same bar always plays the same way. */
export const hash = (bar, salt = 0) => {
  let h = (bar * 2654435761 + salt * 40503 + 12345) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};

export const hz = (semi, root = MUSIC.ROOT) => root * 2 ** (semi / 12);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** The chord holding at `bar` of a state's progression (bars since the state began); a Dorian theme lifts the iv to IV. */
export function chordAt(state, bar, theme = null) {
  const prog = CHORDS[state] ?? CHORDS.off;
  const len = prog.reduce((n, [, bars]) => n + bars, 0);
  let i = ((bar % len) + len) % len;
  let chord = prog[0][0];
  for (const [c, bars] of prog) { if (i < bars) { chord = c; break; } i -= bars; }
  if (theme?.lift && chord[0] === -7 && chord[1] === -4) return [-7, -3, 0];
  return chord;
}

/**
 * The drum pattern of a bar: 16 steps, each a set of hits ('k' kick, 's' snare, 'h' hat,
 * 't' tom) with velocities. Combat drives; the boss plays half-time war drums, filling every
 * other bar from its second phase and doubling up in its third. A martial theme puts the snare
 * on every beat with a drag into it; a heavy one puts toms under the kicks.
 */
export function drumPattern(state, bar, { phase = 0, martial = false, heavy = false } = {}) {
  const steps = Array.from({ length: 16 }, () => []);
  if (state !== 'combat' && state !== 'boss') return steps;
  const r = (i) => hash(bar, 7 + i);
  for (let i = 0; i < 16; i++) {
    if (i % 2 === 0) steps[i].push(['h', i % 4 === 0 ? 0.6 : 0.4]);
    else if (r(i) < (state === 'boss' ? 0.5 : 0.25)) steps[i].push(['h', 0.25]); // ghost hats
  }
  if (state === 'combat') {
    for (const i of [0, 4, 8, 12]) steps[i].push(['k', 1]);
    if (r(20) < 0.5) steps[14].push(['k', 0.7]); else if (r(21) < 0.5) steps[7].push(['k', 0.6]);
    steps[4].push(['s', 0.9]); steps[12].push(['s', 0.9]);
    if (r(22) < 0.35) steps[15].push(['s', 0.4]); // a flam into the next bar
    if (martial) {
      steps[0].push(['s', 0.45]); steps[8].push(['s', 0.45]);
      if (bar % 2 === 1) { steps[2].push(['s', 0.25]); steps[3].push(['s', 0.35]); } // the drag
    }
    if (heavy) { steps[0].push(['t', 0.7]); steps[8].push(['t', 0.7]); }
  } else {
    for (const i of [0, 3, 6, 10]) steps[i].push(['t', i === 0 ? 1 : 0.75]);
    steps[0].push(['k', 1]); steps[8].push(['k', 0.9]);
    steps[8].push(['s', 1]);
    if (r(23) < 0.5) steps[13].push(['t', 0.6]);
    const fill = phase >= 1 ? bar % 2 === 1 : bar % 4 === 3;
    if (fill) for (const i of [12, 13, 14, 15]) steps[i].push(['s', 0.5 + 0.12 * (i - 12)]); // a fill every fourth bar (every other, pressed)
    if (phase >= 2) { steps[4].push(['k', 0.8]); steps[12].push(['k', 0.8]); steps[2].push(['t', 0.5]); steps[14].push(['t', 0.6]); }
  }
  return steps;
}

/** The bass of a bar: 16 steps of semitones above the chord root, or null for a rest. */
export function bassPattern(state, bar) {
  const steps = new Array(16).fill(null);
  if (state !== 'combat' && state !== 'boss') return steps;
  const r = (i) => hash(bar, 40 + i);
  if (state === 'combat') {
    // Eighths on the root, the seventh or the sixth leaning in before the bar turns.
    for (let i = 0; i < 16; i += 2) steps[i] = 0;
    steps[12] = r(1) < 0.5 ? 10 : 8;
    steps[14] = r(2) < 0.5 ? 7 : 0;
    if (r(3) < 0.4) steps[6] = 7;
    if (r(4) < 0.3) steps[9] = 0; // a push on an off-beat
  } else {
    // Sixteenths, hammering, with the flat second grinding against the root.
    for (let i = 0; i < 16; i++) steps[i] = 0;
    steps[3] = 1; steps[7] = 1; steps[11] = r(5) < 0.5 ? 1 : 10; steps[15] = 12;
    if (bar % 2 === 1) { steps[13] = 7; steps[14] = 8; }
  }
  return steps;
}

/** Where the stabs land in a bar (step indices); the boss hits every bar, and every beat in its last phase. */
export function stabSteps(state, bar, phase = 0) {
  if (state === 'combat') return bar % 2 === 0 ? [0, 10] : (hash(bar, 90) < 0.5 ? [8] : []);
  if (state === 'boss') return phase >= 2 ? [0, 4, 6, 8, 12] : [0, 6, bar % 2 === 1 ? 11 : 12];
  return [];
}

/**
 * The lone motif: a phrase (semitones above the chord root, 16th steps) every other bar, or
 * none. Calm and tense draw from the theme's pools; the aftermath settles in two phrases and
 * the win rises.
 */
export function motifPhrase(state, bar, theme = null) {
  if (state === 'aftermath') return bar === 0 ? [[0, 24], [3, 19], [6, 15], [10, 12]] : bar === 2 ? [[0, 19], [4, 15], [8, 12]] : null;
  if (!(state === 'calm' || state === 'menu' || state === 'tense' || state === 'won')) return null;
  if (state !== 'won' && bar % 2 === 1) return null;
  const r = (i) => hash(bar, 120 + i);
  if (state === 'won') return bar % 2 === 0 ? [[0, 12], [4, 16], [8, 19], [12, 24]] : [[0, 19], [6, 16], [12, 12]]; // rising, then settling
  const th = theme ?? THEMES[DEFAULT_THEME];
  const pools = state === 'tense' ? th.pool.tense : th.pool.calm;
  const n = 2 + Math.floor(r(0) * 3);
  const out = [];
  let step = Math.floor(r(1) * 4);
  for (let i = 0; i < n && step < 16; i++) {
    out.push([step, pools[Math.floor(r(2 + i) * pools.length)]]);
    step += 2 + Math.floor(r(10 + i) * 4);
  }
  return out;
}

// ------------------------------------------------------------------ reading the ship

/**
 * What the score needs to know, from the world: the nearest awake hostile, how many are near,
 * whether a boss (the queen, the praetorian) is up and how much of it is left, the nearest
 * sleeper, time since the last fight and the last waking (ctx seconds), a horde or the uplink
 * under way, the squad's health, the director's heat, and the ship's hull class (its theme).
 */
export function snapshot(world, { fightAt = -Infinity, wakeAt = -Infinity, now = 0 } = {}) {
  const s = { status: world?.status ?? 'menu', boss: false, bossHp: 1, near: Infinity, nest: Infinity, awake: 0, fight: now - fightAt, woke: now - wakeAt, horde: false, uplink: false, hp: 1, down: 0, heat: 0, cls: null };
  const lead = world?.squad?.leader;
  if (!lead || !world.aliens) return s;
  s.cls = world.level?.seed ? parseSeed(world.level.seed).cls : null;
  for (const a of world.aliens) {
    if (!a.alive) continue;
    const d = Math.hypot(a.x - lead.x, (a.y - lead.y) * 2); // a deck apart counts double
    if (a.state === 'dormant') { if (d < s.nest) s.nest = d; continue; }
    if (a.royal || a.guard) { s.boss = true; s.bossHp = Math.min(s.bossHp, a.maxHp ? clamp(a.hp / a.maxHp, 0, 1) : 1); } // the queen, or her guard
    if (d < s.near) s.near = d;
    if (d < MUSIC.NEAR) s.awake++;
  }
  const alive = world.marines.filter((m) => m.alive);
  s.hp = alive.length ? alive.reduce((t, m) => t + m.hp / m.maxHp, 0) / alive.length : 0;
  s.down = world.marines.filter((m) => !m.alive || m.down).length;
  s.horde = !!world.director?.horde;
  s.uplink = !!world.uplink;
  s.heat = world.director?.heat ?? 0;
  return s;
}

/** The state to play for a snapshot. */
export function musicState(s) {
  if (s.status === 'won') return 'won';
  if (s.status === 'lost') return 'lost';
  if (s.status === 'menu') return 'menu';
  if (s.status !== 'playing') return 'off';
  if (s.boss && (s.near < MUSIC.NEAR * 1.5 || s.fight < MUSIC.HOLD)) return 'boss';
  if (s.fight < MUSIC.HOLD || s.near < MUSIC.FIGHT) return 'combat';
  if (s.awake > 0 || s.horde || s.uplink || s.heat > MUSIC.HEAT) return 'tense';
  if (s.fight < MUSIC.HOLD + MUSIC.AFTER) return 'aftermath';
  if (s.woke < MUSIC.WAKE) return 'tense';
  return 'calm';
}

/** How hard to play it, 0..1: how many are on the squad, how close, how hurt the squad is; a boss plays harder the less of it is left. */
export function intensity(s) {
  let k = Math.min(1, s.awake / 5) * 0.5 + (1 - clamp(s.hp, 0, 1)) * 0.3 + Math.min(1, s.down / 2) * 0.2;
  if (Number.isFinite(s.near)) k += (1 - clamp(s.near / MUSIC.NEAR, 0, 1)) * 0.3;
  if (s.horde) k = Math.max(k, 0.6);
  if (s.boss) k = Math.max(k, 0.7 + 0.3 * (1 - clamp(s.bossHp ?? 1, 0, 1)));
  return clamp(k, 0, 1);
}

/** The boss's phase, 0..2, from what is left of it (MUSIC.PHASES). */
export function bossPhase(s) {
  if (!s.boss) return 0;
  const hp = clamp(s.bossHp ?? 1, 0, 1);
  return hp <= MUSIC.PHASES[1] ? 2 : hp <= MUSIC.PHASES[0] ? 1 : 0;
}

/** How near the sleepers are, 0..1 (1 on top of a nest): the breath's level. */
export function nestK(s) {
  return Number.isFinite(s.nest) ? clamp(1 - s.nest / MUSIC.NEST, 0, 1) : 0;
}

// ------------------------------------------------------------------ the score

/**
 * The score on an AudioContext (or an OfflineAudioContext), into `dest`. set() picks the
 * state (and the theme, the boss's phase, the nest); scheduleUntil(t) writes the notes up to
 * t, and is called every frame with a little lookahead - or once, for the whole piece, offline.
 * cue() plays a stinger; duck() dips the score under a blast.
 */
export class Score {
  constructor(ctx, dest, { theme = DEFAULT_THEME } = {}) {
    this.ctx = ctx;
    this.state = 'off';
    this.k = 0;            // intensity
    this.phase = 0;        // the boss's phase
    this.nest = 0;         // how near the sleepers (nestK)
    this.bar = 0;          // bars since the state began
    this.beat = 0;         // beats scheduled so far (all states)
    this.beatAt = ctx.currentTime + 0.05; // when the next beat falls
    this.chord = [0, 3, 7];
    this.hordeOn = false;
    this.themeKey = THEMES[theme] ? theme : DEFAULT_THEME;
    this.th = THEMES[this.themeKey];
    this.levels = {};      // the level apply() last set per layer (a cue borrows a layer and puts it back)
    this.padCut = 320;
    this.build(dest);
    this.apply(ctx.currentTime);
  }

  /** A pitch in the theme's key. */
  hz(semi) { return hz(semi + this.th.root); }

  build(dest) {
    const c = this.ctx;
    this.bus = c.createGain();
    this.bus.gain.value = MUSIC.LEVEL;
    // The duck under a blast, then everything through one lowpass, so the lost state can sink the whole sound.
    this.duckGain = c.createGain();
    this.duckGain.gain.value = 1;
    this.tone = c.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 18000;
    this.tone.Q.value = 0.5;
    this.analyser = c.createAnalyser?.() ?? null;
    if (this.analyser) { this.analyser.fftSize = 1024; this.bus.connect(this.analyser); }
    this.bus.connect(this.duckGain).connect(this.tone).connect(dest);
    this.layer = {};
    for (const l of LAYERS) {
      const g = c.createGain();
      g.gain.value = l === 'cue' ? 0.9 : 0;
      g.connect(this.bus);
      this.layer[l] = g;
    }
    const len = Math.floor(c.sampleRate * 1.2);
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let s = 1234567;
    for (let i = 0; i < len; i++) { s = (s * 1103515245 + 12345) >>> 0; d[i] = (s / 2147483648) - 1; }
    this.buildPad();
    this.buildCluster();
    this.buildChoir();
    this.buildMotif();
    this.buildBreath();
  }

  osc(type, freq, dest, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    if (detune) o.detune.value = detune;
    o.connect(dest);
    o.start();
    return o;
  }

  /** The pad: four voices of two detuned saws each, through a lowpass that opens with the intensity. */
  buildPad() {
    const c = this.ctx;
    this.padFilter = c.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 320;
    this.padFilter.Q.value = 0.8;
    const g = c.createGain();
    g.gain.value = 0.045;
    this.padFilter.connect(g).connect(this.layer.pad);
    this.padVoices = [];
    for (let v = 0; v < 4; v++) {
      const f = this.hz(this.chord[v % 3] + (v === 3 ? 12 : 0));
      this.padVoices.push([this.osc('sawtooth', f, this.padFilter, -this.th.spread), this.osc('sawtooth', f, this.padFilter, this.th.spread)]);
    }
    // A slow swell, so the pad breathes.
    const lfo = this.osc('sine', 0.05, (this.padLfo = c.createGain()));
    this.padLfo.gain.value = 0.012;
    this.padLfo.connect(g.gain);
    this.padLfoOsc = lfo;
  }

  /** The cluster: the root and the theme's grinding interval (a minor second, as written) through a bandpass, trembling. */
  buildCluster() {
    const c = this.ctx;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 420;
    f.Q.value = 1.8;
    const trem = c.createGain();
    trem.gain.value = 0.5;
    const lfo = this.osc('sine', 6.5, (this.clusterLfo = c.createGain()));
    this.clusterLfo.gain.value = 0.45;
    this.clusterLfo.connect(trem.gain);
    const g = c.createGain();
    g.gain.value = 0.11;
    f.connect(trem).connect(g).connect(this.layer.cluster);
    this.clusterOsc = [this.osc('sawtooth', this.hz(12), f), this.osc('sawtooth', this.hz(12 + this.th.cluster), f, 4)];
    this.clusterLfoOsc = lfo;
  }

  /** The choir: three saws an octave up, through two formants, with a slow vibrato. */
  buildChoir() {
    const c = this.ctx;
    const sum = c.createGain();
    sum.gain.value = 0.05;
    const formants = [[700, 6], [1150, 7]].map(([freq, q]) => {
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = freq;
      f.Q.value = q;
      f.connect(sum);
      return f;
    });
    this.choirVoices = [];
    for (let v = 0; v < 3; v++) {
      const f = this.hz(this.chord[v] + 24);
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = (v - 1) * 5;
      for (const fm of formants) o.connect(fm);
      o.start();
      this.choirVoices.push(o);
    }
    const vib = this.osc('sine', 5, (this.choirVib = c.createGain()));
    this.choirVib.gain.value = 3;
    for (const o of this.choirVoices) this.choirVib.connect(o.detune);
    this.choirVibOsc = vib;
    sum.connect(this.layer.choir);
  }

  /** The motif's space: a feedback delay (its time is the theme's). */
  buildMotif() {
    const c = this.ctx;
    this.motifIn = c.createGain();
    this.motifIn.gain.value = 1;
    const delay = c.createDelay(1.5);
    delay.delayTime.value = this.th.delay;
    const fb = c.createGain();
    fb.gain.value = 0.38;
    const wet = c.createGain();
    wet.gain.value = 0.5;
    this.motifIn.connect(this.layer.motif);
    this.motifIn.connect(delay).connect(fb).connect(delay);
    delay.connect(wet).connect(this.layer.motif);
    this.motifDelay = delay;
  }

  /** The breath: something asleep in the walls - noise through a bandpass, breathing slowly, with a rumble under it. */
  buildBreath() {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 240;
    f.Q.value = 1.1;
    const breath = c.createGain();
    breath.gain.value = 0.5;
    const lfo = this.osc('sine', 0.27, (this.breathLfo = c.createGain()));
    this.breathLfo.gain.value = 0.45;
    this.breathLfo.connect(breath.gain);
    const low = c.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 70;
    const lg = c.createGain();
    lg.gain.value = 0.9;
    const g = c.createGain();
    g.gain.value = 0.16;
    src.connect(f).connect(breath).connect(g);
    src.connect(low).connect(lg).connect(g);
    g.connect(this.layer.breath);
    src.start();
    this.breathSrc = src;
    this.breathLfoOsc = lfo;
  }

  // ---------------------------------------------------------------- state

  /** The theme of a hull class (THEMES; an unknown or null class plays the hauler's): the key, the colours - the voices glide over. */
  theme(key, at = this.ctx.currentTime) {
    const k = THEMES[key] ? key : DEFAULT_THEME;
    if (k === this.themeKey) return;
    this.themeKey = k;
    this.th = THEMES[k];
    this.motifDelay.delayTime.setTargetAtTime(this.th.delay, at, 0.3);
    for (const [a, b] of this.padVoices) { a.detune.setTargetAtTime(-this.th.spread, at, 0.3); b.detune.setTargetAtTime(this.th.spread, at, 0.3); }
    this.glide(at);
  }

  /**
   * Play `state` at intensity `k` (0..1) from time `at`: the layers ramp, the patterns follow
   * on the beat. `phase` is the boss's, `nest` how near the sleepers (the breath), `cls` the
   * hull class (its theme), `horde` a horde under way (its riser, once).
   */
  set(state, k = 0.5, at = this.ctx.currentTime, { horde = false, phase = 0, nest = 0, cls } = {}) {
    if (cls !== undefined) this.theme(cls, at);
    k = clamp(k, 0, 1);
    nest = clamp(nest, 0, 1);
    const changed = state !== this.state;
    const dk = Math.abs(k - this.k);
    const dn = Math.abs(nest - this.nest);
    const dp = phase !== this.phase;
    this.k = k;
    this.nest = nest;
    this.phase = phase;
    if (changed) {
      this.state = state;
      this.bar = 0;
      this.enter(state, at);
    }
    if (changed || dk > 0.02 || dn > 0.03 || dp) this.apply(at);
    if (horde && !this.hordeOn && (state === 'tense' || state === 'combat')) this.riser(at);
    this.hordeOn = horde;
  }

  /** The layer levels for the state, ramped; the breath from the nest, the choir up with the boss's phase. */
  apply(at) {
    const L = LEVELS[this.state] ?? {};
    const out = this.state === 'aftermath' || this.state === 'won' || this.state === 'lost' ? MUSIC.RAMP.drop : MUSIC.RAMP.out;
    for (const l of LAYERS) {
      if (l === 'cue') continue;
      let v = l === 'breath' ? (BREATH[this.state] ?? 0) * this.nest : (L[l] ?? 0);
      if (v && SCALED.has(l)) v *= 0.55 + 0.45 * this.k;
      if (l === 'choir' && this.state === 'boss') v *= 1 + 0.35 * this.phase;
      this.levels[l] = v;
      const p = this.layer[l].gain;
      p.cancelScheduledValues(at);
      p.setTargetAtTime(v, at, v > 0 ? MUSIC.RAMP.in : out);
    }
    const st = this.state;
    const cut = st === 'calm' || st === 'menu' ? 320 + 300 * this.k : st === 'aftermath' ? 380 : st === 'won' ? 1400 : st === 'lost' ? 240 : 500 + 1100 * this.k;
    this.padCut = cut;
    this.padFilter.frequency.setTargetAtTime(cut, at, 0.8);
    this.clusterLfo.gain.setTargetAtTime(0.2 + 0.3 * this.k, at, 0.5);
  }

  /** What a state does the moment it starts, beyond its levels. */
  enter(state, at) {
    const f = this.tone.frequency;
    f.cancelScheduledValues(at);
    if (state === 'lost') {
      // The sound sinks: the whole score through a closing filter, the heart slowing in the pattern.
      f.setValueAtTime(Math.max(300, f.value), at);
      f.exponentialRampToValueAtTime(260, at + 2.5);
      for (const l of ['drums', 'bass', 'stab', 'choir']) { this.layer[l].gain.cancelScheduledValues(at); this.layer[l].gain.setTargetAtTime(0, at, MUSIC.RAMP.cut); }
      this.bus.gain.cancelScheduledValues(at);
      this.bus.gain.setValueAtTime(MUSIC.LEVEL, at);
      this.bus.gain.setTargetAtTime(0.06, at + 9, 4);
    } else if (state === 'won') {
      f.setTargetAtTime(18000, at, 0.5);
      for (const l of ['drums', 'bass', 'stab', 'cluster']) { this.layer[l].gain.cancelScheduledValues(at); this.layer[l].gain.setTargetAtTime(0, at, MUSIC.RAMP.cut); }
      this.layer.pulse.gain.cancelScheduledValues(at);
      this.layer.pulse.gain.setTargetAtTime(0, at, 0.4);
      this.bus.gain.cancelScheduledValues(at);
      this.bus.gain.setValueAtTime(MUSIC.LEVEL, at);
      this.bus.gain.setTargetAtTime(0.12, at + 16, 5); // the hold, quietly, under the debrief
    } else {
      f.setTargetAtTime(18000, at, 0.5);
      this.bus.gain.cancelScheduledValues(at);
      this.bus.gain.setTargetAtTime(state === 'menu' ? MUSIC.LEVEL * 0.8 : MUSIC.LEVEL, at, 0.5);
      if (state === 'boss') this.cue('boss', at);
    }
  }

  /** A horde's warning: a riser up to where the vents give. */
  riser(at, dur = 6) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 2.5;
    f.frequency.setValueAtTime(220, at);
    f.frequency.exponentialRampToValueAtTime(3600, at + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.5, at + dur - 0.1);
    g.gain.setValueAtTime(0.0001, at + dur);
    src.connect(f).connect(g).connect(this.layer.cluster);
    src.start(at);
    src.stop(at + dur + 0.05);
  }

  /** The score dips under a blast: `depth` 0..0.9 of its level, back over `dur` seconds. */
  duck(depth = 0.3, dur = 0.8, at = this.ctx.currentTime) {
    const g = this.duckGain.gain;
    g.cancelScheduledValues(at);
    g.setValueAtTime(Math.min(1, g.value), at);
    g.linearRampToValueAtTime(1 - clamp(depth, 0, 0.9), at + 0.04);
    g.setTargetAtTime(1, at + dur * 0.35, dur * 0.3);
  }

  // ---------------------------------------------------------------- scheduling

  /** The tempo now: the state's, the theme's offset, and the boss pressing on through its phases. */
  bpm() {
    return (MUSIC.BPM[this.state] ?? 72) + (this.state === 'off' ? 0 : this.th.bpm) + (this.state === 'boss' ? 6 * this.phase : 0);
  }

  spb() { return 60 / this.bpm(); }

  /** The next point of the grid (1/div of a beat, laid from the last beat scheduled) at or after `at`. */
  grid(at, div) {
    const spb = this.spb();
    const step = spb / Math.max(1, div);
    let t = this.beatAt - spb;
    while (t > at) t -= step;
    while (t < at + 0.005) t += step;
    return t;
  }

  /** The beats up to `t`, into the graph. */
  scheduleUntil(t) {
    const now = this.ctx.currentTime;
    // After a pause or a hidden tab: pick up on a fresh beat instead of playing the backlog at once.
    if (this.beatAt < now - 0.05) this.beatAt = now + 0.02;
    let n = 0;
    while (this.beatAt < t && n++ < 64) {
      const spb = this.spb();
      if (this.state !== 'off') this.scheduleBeat(this.beatAt, spb);
      this.beatAt += spb;
      this.beat++;
      if (this.beat % 4 === 0 && this.state !== 'off') this.bar++;
    }
  }

  /** One beat: the chord on the bar line, then four sixteenth steps of the patterns (the theme's swing on the off-beats). */
  scheduleBeat(t, spb) {
    const st = this.state;
    const th = this.th;
    const beatInBar = this.beat % 4;
    const bar = this.bar;
    const sw = th.swing * spb / 4;
    if (beatInBar === 0) {
      this.chord = chordAt(st, bar, th);
      this.glide(t);
      const phrase = motifPhrase(st, bar, th);
      if (phrase) for (const [step, semi] of phrase) this.motifNote(t + step * spb / 4 + (step % 2 ? sw : 0), this.chord[0] + semi, spb * 1.5);
    }
    const drums = drumPattern(st, bar, { phase: this.phase, martial: th.martial, heavy: th.heavy });
    const bass = bassPattern(st, bar);
    const stabs = stabSteps(st, bar, this.phase);
    const L = LEVELS[st] ?? {};
    for (let q = 0; q < 4; q++) {
      const step = beatInBar * 4 + q;
      const at = t + q * spb / 4 + (q % 2 ? sw : 0);
      if (L.pulse && q === 0) {
        if (st === 'tense' || st === 'lost' || st === 'aftermath') this.pulse(at, st === 'aftermath' ? 0.7 : 1, spb); // the heart (the theme's)
        else if (!L.drums) this.kick(at, 0.8, 80);
      }
      if (L.drums) for (const [hit, vel] of drums[step]) this.drum(hit, at, vel);
      if (L.bass && bass[step] !== null) this.bassNote(at, this.chord[0] + bass[step] - 12, spb / 4 * (st === 'boss' ? 0.9 : 1.6));
      if (L.stab && stabs.includes(step)) this.stab(at, spb * 0.9);
    }
  }

  /** The pad, choir and cluster voices glide to the chord, in the theme's key. */
  glide(t) {
    const ch = this.chord;
    this.padVoices.forEach((pair, v) => {
      const f = this.hz(ch[v % 3] + (v === 3 ? 12 : 0));
      for (const o of pair) o.frequency.setTargetAtTime(f, t, 0.12);
    });
    this.choirVoices.forEach((o, v) => o.frequency.setTargetAtTime(this.hz(ch[v] + 24), t, 0.15));
    this.clusterOsc[0].frequency.setTargetAtTime(this.hz(ch[0] + 12), t, 0.1);
    this.clusterOsc[1].frequency.setTargetAtTime(this.hz(ch[0] + 12 + this.th.cluster), t, 0.1);
  }

  // ---------------------------------------------------------------- cues

  /**
   * A stinger (CUES) at `at`, moved onto the grid where the cue asks for it. Returns when it
   * plays, or null when the score is off or the cue unknown.
   */
  cue(kind, at = this.ctx.currentTime) {
    const C = CUES[kind];
    if (!C || this.state === 'off') return null;
    const t = C.grid ? this.grid(at, C.grid) : at;
    const out = this.layer.cue;
    const r = this.chord[0];
    const spb = this.spb();
    switch (kind) {
      case 'clear':
        this.brass(out, [r, r + 4, r + 7, r + 12], t, 4, 0.11, 0.5);
        [12, 16, 19, 24].forEach((s, i) => this.motifNote(t + i * 0.18, r + s, 1.2));
        break;
      case 'down':
        this.toneHit(out, t, 0.7, 180, 0.5, 45);
        this.noiseHit(out, t, 0.25, 'lowpass', 300, 0.7, 0.5);
        this.duck(0.35, 1.2, t);
        break;
      case 'died': {
        const f = this.hz(r + 12);
        this.toneHit(out, t, 3, f, 0.3);
        this.toneHit(out, t, 1.8, f * 2.41, 0.08);
        this.padFilter.frequency.cancelScheduledValues(t);
        this.padFilter.frequency.setTargetAtTime(180, t, 0.2);
        this.padFilter.frequency.setTargetAtTime(this.padCut, t + 2, 1);
        this.duck(0.5, 2.5, t);
        break;
      }
      case 'wave':
        this.toneHit(out, t, 0.5, 90, 0.7, 32);
        this.noiseHit(out, t, 1.2, 'highpass', 3000, 0.5, 0.35);
        this.brass(out, [r - 12, r, r + 7], t, 1.2, 0.1, 0.01);
        break;
      case 'find':
        [12, 16, 19, 24].forEach((s, i) => this.motifNote(t + i * 0.09, r + s, 0.5));
        break;
      case 'uplink':
        this.motifNote(t, r + 19, 1.2);
        this.motifNote(t + spb / 2, r + 24, 2);
        break;
      case 'rescue':
        this.brass(out, [r, r + 3, r + 7, r + 14], t, 2.5, 0.08, 0.6);
        break;
      case 'breaking': {
        const g = this.layer.cluster.gain;
        g.cancelScheduledValues(t);
        g.setTargetAtTime(0.65, t, 0.1);
        g.setTargetAtTime(this.levels.cluster ?? 0, t + 2.5, 0.8);
        this.clusterLfo.gain.setTargetAtTime(0.5, t, 0.1);
        this.clusterLfo.gain.setTargetAtTime(0.2 + 0.3 * this.k, t + 2.5, 0.8);
        break;
      }
      case 'rally':
        [12, 15, 19].forEach((s, i) => this.motifNote(t + i * 0.12, r + s, 0.4));
        this.motifNote(t + 0.36, r + 24, 1.4);
        break;
      case 'revive':
        this.motifNote(t, r + 7, 0.6);
        this.motifNote(t + 0.25, r + 12, 1.2);
        break;
      case 'reactor':
        this.toneHit(out, t, 1.6, 60, 1, 28);
        this.noiseHit(out, t, 2.5, 'lowpass', 400, 0.7, 0.8);
        this.brass(out, [r - 12, r - 5, r], t, 2.5, 0.15, 0.02);
        this.duck(0.6, 3, t);
        break;
      case 'boss':
        for (let i = 0; i < 4; i++) this.toneHit(out, t + i * spb / 8, 0.2, 118, 0.5 + 0.12 * i, 62); // the roll
        this.toneHit(out, t + spb / 2, 0.4, 95, 1, 38);
        this.brass(out, [r + 12, r + 13, r + 19, r + 24], t + spb / 2, 1.4, 0.16, 0.01); // the flat second in it
        break;
    }
    return t;
  }

  // ---------------------------------------------------------------- instruments

  env(dest, t, dur, peak, attack = 0.004) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(dest);
    return g;
  }

  /** The kick, or the heart: a sine dropping from `from` Hz. */
  kick(t, vel, from = 90) {
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.11);
    o.connect(this.env(this.layer.pulse, t, 0.34, 0.9 * vel));
    o.start(t);
    o.stop(t + 0.36);
  }

  /** The tense pulse, in the theme's voice: a heart, a clock, a station's thud, the barge's hammer. */
  pulse(t, vel, spb) {
    const d = this.layer.pulse;
    switch (this.th.pulse) {
      case 'tick':
        this.noiseHit(d, t, 0.03, 'highpass', 7000, 1, 0.5 * vel);
        this.toneHit(d, t, 0.06, this.hz(36), 0.12 * vel);
        this.noiseHit(d, t + spb / 2, 0.03, 'highpass', 5000, 1, 0.3 * vel);
        break;
      case 'thud':
        this.toneHit(d, t, 0.25, 55, 0.8 * vel, 40);
        this.noiseHit(d, t, 0.12, 'lowpass', 200, 0.7, 0.5 * vel);
        this.toneHit(d, t + 0.03, 0.08, 1870, 0.07 * vel);
        break;
      case 'hammer':
        this.toneHit(d, t, 0.3, 118, 0.9 * vel, 60);
        this.noiseHit(d, t, 0.06, 'bandpass', 2400, 3, 0.35 * vel);
        break;
      default:
        this.kick(t, 0.9 * vel, 70);
        this.kick(t + 0.17, 0.55 * vel, 60);
    }
  }

  noiseHit(dest, t, dur, type, freq, q, vel) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    src.connect(f).connect(this.env(dest, t, dur, vel));
    src.start(t, hash(Math.floor(t * 97), 3) * 0.5);
    src.stop(t + dur + 0.02);
  }

  drum(hit, t, vel) {
    const d = this.layer.drums;
    if (hit === 'h') this.noiseHit(d, t, 0.045, 'highpass', this.th.hat, 0.7, 0.35 * vel);
    else if (hit === 's') { this.noiseHit(d, t, 0.16, 'bandpass', 1900, 0.9, 0.7 * vel); this.toneHit(d, t, 0.1, 185, 0.4 * vel); }
    else if (hit === 'k') this.kick(t, vel, 95);
    else if (hit === 't') { this.toneHit(d, t, 0.3, 118, 0.9 * vel, 62); this.noiseHit(d, t, 0.08, 'lowpass', 900, 0.7, 0.25 * vel); }
  }

  toneHit(dest, t, dur, freq, vel, to = null) {
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    o.connect(this.env(dest, t, dur, vel));
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** The bass: a saw and a square an octave under it, through a snapping lowpass. */
  bassNote(t, semi, dur) {
    const c = this.ctx;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 4;
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(160, t + dur);
    f.connect(this.env(this.layer.bass, t, dur, 0.28, 0.003));
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = this.hz(semi);
    o.connect(f);
    o.start(t);
    o.stop(t + dur + 0.02);
    const sub = c.createOscillator();
    sub.type = 'square';
    sub.frequency.value = this.hz(semi - 12);
    const sg = c.createGain();
    sg.gain.value = 0.35;
    sub.connect(sg).connect(f);
    sub.start(t);
    sub.stop(t + dur + 0.02);
  }

  /** Brass: a chord (semitones) in detuned saws through a filter that opens and shuts, `attack` seconds in. */
  brass(dest, semis, t, dur, peak, attack) {
    const c = this.ctx;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(380, t);
    f.frequency.linearRampToValueAtTime(2600, t + Math.max(0.03, attack));
    f.frequency.exponentialRampToValueAtTime(300, t + dur);
    f.connect(this.env(dest, t, dur, peak, attack));
    for (const semi of semis) {
      for (const det of [-7, 7]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = this.hz(semi);
        o.detune.value = det;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.02);
      }
    }
  }

  /** A brass stab on the chord, an octave up. */
  stab(t, dur) {
    this.brass(this.layer.stab, this.chord.map((s) => s + 12), t, dur, 0.12, 0.01);
  }

  /** The lone motif, in the theme's voice, with a long tail into the delay. */
  motifNote(t, semi, dur) {
    const c = this.ctx;
    const f = this.hz(semi);
    const len = dur * 2.2;
    const tone = (type, freq, peak, attack, through = null, life = len) => {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const g = this.env(this.motifIn, t, life, peak, attack);
      if (through) { through.connect(g); o.connect(through); } else o.connect(g);
      o.start(t);
      o.stop(t + life + 0.05);
      return o;
    };
    const vibrato = (o, rate, depth) => {
      const v = c.createOscillator();
      v.frequency.value = rate;
      const vg = c.createGain();
      vg.gain.value = depth;
      v.connect(vg).connect(o.detune);
      v.start(t);
      v.stop(t + len + 0.05);
    };
    switch (this.th.voice) {
      case 'glass':
        tone('sine', f, 0.2, 0.01);
        tone('sine', f * 3, 0.05, 0.01, null, len * 0.5);
        break;
      case 'horn': {
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 900;
        lp.Q.value = 1;
        vibrato(tone('triangle', f, 0.3, 0.08, lp), 5, 4);
        break;
      }
      case 'flute':
        vibrato(tone('sine', f, 0.22, 0.12), 5.5, 10);
        this.noiseHit(this.motifIn, t, 0.12, 'highpass', 2000, 0.7, 0.03); // the breath on the attack
        break;
      case 'bell':
        tone('sine', f, 0.18, 0.005, null, len * 1.6);
        tone('sine', f * 2.76, 0.06, 0.005, null, len * 0.6);
        break;
      default:
        vibrato(tone('sine', f, 0.22, 0.05), 4.5, 6);
    }
  }

  // ---------------------------------------------------------------- meters

  /** The bus's level right now (RMS, 0..1), for checks. */
  level() {
    if (!this.analyser) return 0;
    const d = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(d);
    let s = 0;
    for (let i = 0; i < d.length; i++) s += d[i] * d[i];
    return Math.sqrt(s / d.length);
  }

  /** Stop the oscillators that run all the time (the rest stop on their own). */
  stop() {
    for (const o of [...this.padVoices.flat(), ...this.choirVoices, ...this.clusterOsc, this.padLfoOsc, this.clusterLfoOsc, this.choirVibOsc, this.breathSrc, this.breathLfoOsc]) { try { o.stop(); } catch { /* already stopped */ } }
    this.state = 'off';
  }
}
