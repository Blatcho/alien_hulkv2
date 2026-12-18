// The score: adaptive music, synthesised in WebAudio (no recordings), in D minor.
//
// Each frame the sound reads the ship (snapshot) and the score picks a state from it
// (musicState) and how hard to play it (intensity):
//   calm    - a dark pad and, now and then, a lone motif: the squad is alone
//   tense   - a heartbeat and a grinding minor second: something is awake, or the ship is listening
//   combat  - drums, a bass ostinato and brass stabs: hostiles within reach, or rounds going out
//   boss    - the same at a run, with war drums and a choir: the queen or her guard is up
//   won     - the drums stop, the chords lift to the major and hold
//   lost    - the sound sinks, the heart slows and stops
// The layers (pad, pulse, drums, bass, stab, motif, cluster, choir) are always there; a state
// sets each one's level and the ramps take care of the transition, while the patterns and the
// tempo change on the next beat. Notes are scheduled a little ahead of the clock (scheduleUntil)
// so the game's frame rate never reaches the groove. The patterns are a pure function of the bar
// number, so the score is testable without an AudioContext and the sim's rng never hears it.
// Score works on an OfflineAudioContext too (tools/dev/score-render.mjs).

export const MUSIC = {
  ROOT: 73.42,          // D2: the key is D minor; the sub plays an octave under it
  NEAR: 32,             // m: an awake hostile this close is tension
  FIGHT: 16,            // m: this close is combat
  HOLD: 7,              // s: combat holds this long after the last shot or strike
  WAKE: 12,             // s: tension holds this long after something wakes
  HEAT: 90,             // director heat (config HORDE: a horde rolls past 175) at which the ship is listening
  LOOK: 0.5,            // s: notes are scheduled this far ahead
  LEVEL: 0.6,           // the score's bus under the effects
  BPM: { off: 72, calm: 66, tense: 80, combat: 132, boss: 144, won: 72, lost: 56 },
  RAMP: { in: 0.6, out: 1.4, cut: 0.15 }, // s: time constants for a layer coming in, going out, stopping dead
};

export const STATES = ['off', 'calm', 'tense', 'combat', 'boss', 'won', 'lost'];
export const LAYERS = ['pad', 'pulse', 'drums', 'bass', 'stab', 'motif', 'cluster', 'choir'];

// Each state's level per layer (0 = silent). `k` layers scale with the intensity.
export const LEVELS = {
  off: {},
  calm: { pad: 0.5, motif: 0.4 },
  tense: { pad: 0.55, pulse: 0.55, cluster: 0.5, motif: 0.25 },
  combat: { pad: 0.45, pulse: 0.5, drums: 0.7, bass: 0.6, stab: 0.5 },
  boss: { pad: 0.6, pulse: 0.6, drums: 0.8, bass: 0.7, stab: 0.6, choir: 0.5, cluster: 0.3 },
  won: { pad: 0.7, choir: 0.45, motif: 0.3 },
  lost: { pad: 0.5, cluster: 0.35, pulse: 0.4 },
};
const SCALED = new Set(['drums', 'bass', 'stab', 'cluster', 'pulse']);

// Chords as semitones from the root, with how many bars each holds; a progression loops.
export const CHORDS = {
  off: [[[0, 3, 7], 4]],
  calm: [[[0, 3, 7], 4], [[-4, 0, 3], 4], [[-7, -4, 0], 2], [[0, 3, 7], 2]],             // i VI iv i
  tense: [[[0, 3, 7], 2], [[1, 5, 8], 2], [[0, 3, 7], 2], [[-5, -2, 2], 2]],             // i bII i v
  combat: [[[0, 3, 7], 2], [[0, 3, 7], 2], [[-4, 0, 3], 2], [[1, 5, 8], 2]],             // i i VI bII
  boss: [[[0, 3, 7], 1], [[1, 5, 8], 1], [[0, 3, 7], 1], [[-2, 2, 5], 1]],              // i bII i bVII (Phrygian)
  won: [[[-4, 0, 3], 2], [[-7, -4, 0], 2], [[0, 4, 7], 4]],                             // VI iv I (the major, at last)
  lost: [[[-7, -4, 0], 2], [[0, 3, 7], 2], [[-2, 0, 7], 4]],                            // iv i, then a bare fifth sinking
};

/** A small hash for the patterns: the same bar always plays the same way. */
export const hash = (bar, salt = 0) => {
  let h = (bar * 2654435761 + salt * 40503 + 12345) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};

export const hz = (semi) => MUSIC.ROOT * 2 ** (semi / 12);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** The chord holding at `bar` of a state's progression (bars since the state began). */
export function chordAt(state, bar) {
  const prog = CHORDS[state] ?? CHORDS.off;
  const len = prog.reduce((n, [, bars]) => n + bars, 0);
  let i = ((bar % len) + len) % len;
  for (const [chord, bars] of prog) { if (i < bars) return chord; i -= bars; }
  return prog[0][0];
}

/**
 * The drum pattern of a bar: 16 steps, each a set of hits ('k' kick, 's' snare, 'h' hat,
 * 't' tom) with velocities. Combat drives; the boss plays half-time war drums.
 */
export function drumPattern(state, bar) {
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
  } else {
    for (const i of [0, 3, 6, 10]) steps[i].push(['t', i === 0 ? 1 : 0.75]);
    steps[0].push(['k', 1]); steps[8].push(['k', 0.9]);
    steps[8].push(['s', 1]);
    if (r(23) < 0.5) steps[13].push(['t', 0.6]);
    if (bar % 4 === 3) for (const i of [12, 13, 14, 15]) steps[i].push(['s', 0.5 + 0.12 * (i - 12)]); // a fill every fourth bar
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

/** Where the stabs land in a bar (step indices); the boss hits every bar. */
export function stabSteps(state, bar) {
  if (state === 'combat') return bar % 2 === 0 ? [0, 10] : (hash(bar, 90) < 0.5 ? [8] : []);
  if (state === 'boss') return [0, 6, bar % 2 === 1 ? 11 : 12];
  return [];
}

/** The lone motif: a phrase (semitones above the chord root, 16th steps) every other bar, or none. */
export function motifPhrase(state, bar) {
  if (!(state === 'calm' || state === 'tense' || state === 'won')) return null;
  if (state !== 'won' && bar % 2 === 1) return null;
  const r = (i) => hash(bar, 120 + i);
  if (state === 'won') return bar % 2 === 0 ? [[0, 12], [4, 16], [8, 19], [12, 24]] : [[0, 19], [6, 16], [12, 12]]; // rising, then settling
  const pools = state === 'calm' ? [12, 15, 19, 22, 24, 27] : [12, 13, 15, 18, 19, 25];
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
 * whether a boss (the queen, the praetorian) is up, time since the last fight and the last waking (ctx seconds), a horde
 * or the uplink under way, the squad's health and the director's heat.
 */
export function snapshot(world, { fightAt = -Infinity, wakeAt = -Infinity, now = 0 } = {}) {
  const s = { status: world?.status ?? 'menu', boss: false, near: Infinity, awake: 0, fight: now - fightAt, woke: now - wakeAt, horde: false, uplink: false, hp: 1, down: 0, heat: 0 };
  const lead = world?.squad?.leader;
  if (!lead || !world.aliens) return s;
  for (const a of world.aliens) {
    if (!a.alive || a.state === 'dormant') continue;
    const d = Math.hypot(a.x - lead.x, (a.y - lead.y) * 2); // a deck apart counts double
    if (a.royal || a.guard) s.boss = true; // the queen, or her guard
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
  if (s.status !== 'playing') return 'off';
  if (s.boss && (s.near < MUSIC.NEAR * 1.5 || s.fight < MUSIC.HOLD)) return 'boss';
  if (s.fight < MUSIC.HOLD || s.near < MUSIC.FIGHT) return 'combat';
  if (s.awake > 0 || s.horde || s.uplink || s.woke < MUSIC.WAKE || s.heat > MUSIC.HEAT) return 'tense';
  return 'calm';
}

/** How hard to play it, 0..1: how many are on the squad, how close, how hurt the squad is. */
export function intensity(s) {
  let k = Math.min(1, s.awake / 5) * 0.5 + (1 - clamp(s.hp, 0, 1)) * 0.3 + Math.min(1, s.down / 2) * 0.2;
  if (Number.isFinite(s.near)) k += (1 - clamp(s.near / MUSIC.NEAR, 0, 1)) * 0.3;
  if (s.horde) k = Math.max(k, 0.6);
  if (s.boss) k = Math.max(k, 0.7);
  return clamp(k, 0, 1);
}

// ------------------------------------------------------------------ the score

/**
 * The score on an AudioContext (or an OfflineAudioContext), into `dest`. set() picks the
 * state; scheduleUntil(t) writes the notes up to t, and is called every frame with a little
 * lookahead - or once, for the whole piece, offline.
 */
export class Score {
  constructor(ctx, dest) {
    this.ctx = ctx;
    this.state = 'off';
    this.k = 0;            // intensity
    this.bar = 0;          // bars since the state began
    this.beat = 0;         // beats scheduled so far (all states)
    this.beatAt = ctx.currentTime + 0.05; // when the next beat falls
    this.chord = [0, 3, 7];
    this.hordeOn = false;
    this.build(dest);
    this.apply(ctx.currentTime);
  }

  build(dest) {
    const c = this.ctx;
    this.bus = c.createGain();
    this.bus.gain.value = MUSIC.LEVEL;
    // Everything through one lowpass, so the lost state can sink the whole sound.
    this.tone = c.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 18000;
    this.tone.Q.value = 0.5;
    this.analyser = c.createAnalyser?.() ?? null;
    if (this.analyser) { this.analyser.fftSize = 1024; this.bus.connect(this.analyser); }
    this.bus.connect(this.tone).connect(dest);
    this.layer = {};
    for (const l of LAYERS) {
      const g = c.createGain();
      g.gain.value = 0;
      g.connect(this.bus);
      this.layer[l] = g;
    }
    this.buildPad();
    this.buildCluster();
    this.buildChoir();
    this.buildMotif();
    const len = Math.floor(c.sampleRate * 1.2);
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let s = 1234567;
    for (let i = 0; i < len; i++) { s = (s * 1103515245 + 12345) >>> 0; d[i] = (s / 2147483648) - 1; }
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
      const f = hz(this.chord[v % 3] + (v === 3 ? 12 : 0));
      this.padVoices.push([this.osc('sawtooth', f, this.padFilter, -6), this.osc('sawtooth', f, this.padFilter, 6)]);
    }
    // A slow swell, so the pad breathes.
    const lfo = this.osc('sine', 0.05, (this.padLfo = c.createGain()));
    this.padLfo.gain.value = 0.012;
    this.padLfo.connect(g.gain);
    this.padLfoOsc = lfo;
  }

  /** The cluster: a minor second (root and flat second) through a bandpass, trembling. */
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
    this.clusterOsc = [this.osc('sawtooth', hz(12), f), this.osc('sawtooth', hz(13), f, 4)];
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
      const f = hz(this.chord[v] + 24);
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

  /** The motif's space: a feedback delay. */
  buildMotif() {
    const c = this.ctx;
    this.motifIn = c.createGain();
    this.motifIn.gain.value = 1;
    const delay = c.createDelay(1.5);
    delay.delayTime.value = 0.42;
    const fb = c.createGain();
    fb.gain.value = 0.38;
    const wet = c.createGain();
    wet.gain.value = 0.5;
    this.motifIn.connect(this.layer.motif);
    this.motifIn.connect(delay).connect(fb).connect(delay);
    delay.connect(wet).connect(this.layer.motif);
  }

  // ---------------------------------------------------------------- state

  /** Play `state` at intensity `k` (0..1) from time `at`: the layers ramp, the patterns follow on the beat. */
  set(state, k = 0.5, at = this.ctx.currentTime, { horde = false } = {}) {
    k = clamp(k, 0, 1);
    const changed = state !== this.state;
    const dk = Math.abs(k - this.k);
    this.k = k;
    if (changed) {
      this.state = state;
      this.bar = 0;
      this.enter(state, at);
    }
    if (changed || dk > 0.02) this.apply(at);
    if (horde && !this.hordeOn && (state === 'tense' || state === 'combat')) this.riser(at);
    this.hordeOn = horde;
  }

  /** The layer levels for the state, ramped. */
  apply(at) {
    const L = LEVELS[this.state] ?? {};
    for (const l of LAYERS) {
      let v = L[l] ?? 0;
      if (v && SCALED.has(l)) v *= 0.55 + 0.45 * this.k;
      const p = this.layer[l].gain;
      p.cancelScheduledValues(at);
      p.setTargetAtTime(v, at, v > 0 ? MUSIC.RAMP.in : MUSIC.RAMP.out);
    }
    const cut = this.state === 'calm' ? 320 + 300 * this.k : this.state === 'won' ? 1400 : this.state === 'lost' ? 240 : 500 + 1100 * this.k;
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
      this.bus.gain.setTargetAtTime(MUSIC.LEVEL, at, 0.5);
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

  // ---------------------------------------------------------------- scheduling

  /** The beats up to `t`, into the graph. */
  scheduleUntil(t) {
    const now = this.ctx.currentTime;
    // After a pause or a hidden tab: pick up on a fresh beat instead of playing the backlog at once.
    if (this.beatAt < now - 0.05) this.beatAt = now + 0.02;
    let n = 0;
    while (this.beatAt < t && n++ < 64) {
      const spb = 60 / (MUSIC.BPM[this.state] ?? 72);
      if (this.state !== 'off') this.scheduleBeat(this.beatAt, spb);
      this.beatAt += spb;
      this.beat++;
      if (this.beat % 4 === 0 && this.state !== 'off') this.bar++;
    }
  }

  /** One beat: the chord on the bar line, then four sixteenth steps of the patterns. */
  scheduleBeat(t, spb) {
    const st = this.state;
    const beatInBar = this.beat % 4;
    const bar = this.bar;
    if (beatInBar === 0) {
      this.chord = chordAt(st, bar);
      this.glide(t);
      const phrase = motifPhrase(st, bar);
      if (phrase) for (const [step, semi] of phrase) this.motifNote(t + step * spb / 4, this.chord[0] + semi, spb * 1.5);
    }
    const drums = drumPattern(st, bar);
    const bass = bassPattern(st, bar);
    const stabs = stabSteps(st, bar);
    const L = LEVELS[st] ?? {};
    for (let q = 0; q < 4; q++) {
      const step = beatInBar * 4 + q;
      const at = t + q * spb / 4;
      if (L.pulse && q === 0) {
        if (st === 'tense' || st === 'lost') { this.kick(at, 0.9, 70); this.kick(at + 0.17, 0.55, 60); } // the heart
        else if (!L.drums) this.kick(at, 0.8, 80);
      }
      if (L.drums) for (const [hit, vel] of drums[step]) this.drum(hit, at, vel);
      if (L.bass && bass[step] !== null) this.bassNote(at, this.chord[0] + bass[step] - 12, spb / 4 * (st === 'boss' ? 0.9 : 1.6));
      if (L.stab && stabs.includes(step)) this.stab(at, spb * 0.9);
    }
  }

  /** The pad and choir voices glide to the chord. */
  glide(t) {
    const ch = this.chord;
    this.padVoices.forEach((pair, v) => {
      const f = hz(ch[v % 3] + (v === 3 ? 12 : 0));
      for (const o of pair) o.frequency.setTargetAtTime(f, t, 0.12);
    });
    this.choirVoices.forEach((o, v) => o.frequency.setTargetAtTime(hz(ch[v] + 24), t, 0.15));
    this.clusterOsc[0].frequency.setTargetAtTime(hz(ch[0] + 12), t, 0.1);
    this.clusterOsc[1].frequency.setTargetAtTime(hz(ch[0] + 13), t, 0.1);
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
    if (hit === 'h') this.noiseHit(d, t, 0.045, 'highpass', 6500, 0.7, 0.35 * vel);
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
    o.frequency.value = hz(semi);
    o.connect(f);
    o.start(t);
    o.stop(t + dur + 0.02);
    const sub = c.createOscillator();
    sub.type = 'square';
    sub.frequency.value = hz(semi - 12);
    const sg = c.createGain();
    sg.gain.value = 0.35;
    sub.connect(sg).connect(f);
    sub.start(t);
    sub.stop(t + dur + 0.02);
  }

  /** A brass stab: the chord in detuned saws through a filter that opens and shuts. */
  stab(t, dur) {
    const c = this.ctx;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(380, t);
    f.frequency.linearRampToValueAtTime(2600, t + 0.03);
    f.frequency.exponentialRampToValueAtTime(300, t + dur);
    f.connect(this.env(this.layer.stab, t, dur, 0.12, 0.01));
    for (const semi of this.chord) {
      for (const det of [-7, 7]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz(semi + 12);
        o.detune.value = det;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.02);
      }
    }
  }

  /** The lone motif: a sine with a slow vibrato and a long tail, into the delay. */
  motifNote(t, semi, dur) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.value = hz(semi);
    const vib = c.createOscillator();
    vib.frequency.value = 4.5;
    const vg = c.createGain();
    vg.gain.value = 6;
    vib.connect(vg).connect(o.detune);
    o.connect(this.env(this.motifIn, t, dur * 2.2, 0.22, 0.05));
    o.start(t); vib.start(t);
    o.stop(t + dur * 2.2 + 0.05); vib.stop(t + dur * 2.2 + 0.05);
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
    for (const o of [...this.padVoices.flat(), ...this.choirVoices, ...this.clusterOsc, this.padLfoOsc, this.clusterLfoOsc, this.choirVibOsc]) { try { o.stop(); } catch { /* already stopped */ } }
    this.state = 'off';
  }
}
