// The score (src/audio/music.js): what it plays for a ship's state, the patterns, and the
// scheduler - on a fake AudioContext, since vitest has none (and the browser check is
// tools/dev/score-render.mjs, which renders the states offline).
import { describe, expect, it } from 'vitest';
import { CHORDS, LAYERS, LEVELS, MUSIC, STATES, Score, bassPattern, chordAt, drumPattern, hash, hz, intensity, motifPhrase, musicState, snapshot, stabSteps } from '../src/audio/music.js';

const calmShip = () => ({ status: 'playing', boss: false, near: Infinity, awake: 0, fight: 99, woke: 99, horde: false, uplink: false, hp: 1, down: 0, heat: 0 });

/** Enough of WebAudio for Score: nodes connect, params take automation, sources record when they start. */
function fakeCtx() {
  const param = (value = 0) => ({ value, setValueAtTime() { return this; }, linearRampToValueAtTime() { return this; }, exponentialRampToValueAtTime() { return this; }, setTargetAtTime() { return this; }, cancelScheduledValues() { return this; } });
  const node = (extra = {}) => ({ connect(n) { return n; }, disconnect() {}, ...extra });
  const ctx = {
    currentTime: 0, sampleRate: 8000, destination: node(), started: [],
    createGain: () => node({ gain: param(1) }),
    createBiquadFilter: () => node({ type: 'lowpass', frequency: param(350), Q: param(1) }),
    createOscillator: () => node({ type: 'sine', frequency: param(440), detune: param(0), start(t = ctx.currentTime) { ctx.started.push(['osc', t]); }, stop() {} }),
    createBufferSource: () => node({ buffer: null, loop: false, start(t = ctx.currentTime) { ctx.started.push(['noise', t]); }, stop() {} }),
    createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) }),
    createDelay: () => node({ delayTime: param(0) }),
    createAnalyser: () => node({ fftSize: 32, getFloatTimeDomainData(d) { d.fill(0); } }),
  };
  return ctx;
}

describe('the state of the score', () => {
  it('is calm alone, tense when something is awake or the ship is listening, combat in reach, the boss for the queen', () => {
    expect(musicState(calmShip())).toBe('calm');
    expect(musicState({ ...calmShip(), awake: 1, near: 28 })).toBe('tense');
    expect(musicState({ ...calmShip(), woke: 3 })).toBe('tense');
    expect(musicState({ ...calmShip(), heat: MUSIC.HEAT + 1 })).toBe('tense');
    expect(musicState({ ...calmShip(), horde: true })).toBe('tense');
    expect(musicState({ ...calmShip(), uplink: true })).toBe('tense');
    expect(musicState({ ...calmShip(), awake: 2, near: 9 })).toBe('combat');
    expect(musicState({ ...calmShip(), fight: 2 })).toBe('combat');
    expect(musicState({ ...calmShip(), boss: true, near: 40 })).toBe('boss');
    expect(musicState({ ...calmShip(), boss: true, near: 200, fight: 99 })).toBe('calm'); // she is up, but far off
  });

  it('holds combat after the last shot, then falls back to tension while they are still awake', () => {
    expect(musicState({ ...calmShip(), awake: 1, near: 25, fight: MUSIC.HOLD - 1 })).toBe('combat');
    expect(musicState({ ...calmShip(), awake: 1, near: 25, fight: MUSIC.HOLD + 1 })).toBe('tense');
    expect(musicState({ ...calmShip(), fight: MUSIC.HOLD + 1, woke: MUSIC.WAKE + 1 })).toBe('calm');
  });

  it('ends with the ship: won, lost, or nothing on a menu', () => {
    expect(musicState({ ...calmShip(), status: 'won', fight: 1 })).toBe('won');
    expect(musicState({ ...calmShip(), status: 'lost', boss: true, near: 2 })).toBe('lost');
    expect(musicState({ ...calmShip(), status: 'menu' })).toBe('off');
  });

  it('plays harder with the numbers on the squad, their wounds, a horde and the queen', () => {
    const quiet = intensity(calmShip());
    expect(quiet).toBe(0);
    const some = intensity({ ...calmShip(), awake: 2, near: 20 });
    const many = intensity({ ...calmShip(), awake: 5, near: 4 });
    expect(some).toBeGreaterThan(quiet);
    expect(many).toBeGreaterThan(some);
    expect(intensity({ ...calmShip(), hp: 0.3, down: 2 })).toBeGreaterThan(intensity({ ...calmShip(), hp: 0.9 }));
    expect(intensity({ ...calmShip(), horde: true })).toBeGreaterThanOrEqual(0.6);
    expect(intensity({ ...calmShip(), boss: true })).toBeGreaterThanOrEqual(0.7);
    expect(intensity({ ...calmShip(), awake: 40, near: 0, hp: -1, down: 9, boss: true })).toBe(1);
  });

  it('reads the world: the nearest awake hostile, the queen, the squad, a horde, the uplink, the heat', () => {
    const world = {
      status: 'playing', uplink: null,
      squad: { leader: { x: 10, y: 0 } },
      marines: [{ alive: true, hp: 50, maxHp: 100, down: false }, { alive: true, hp: 100, maxHp: 100, down: true }, { alive: false, hp: 0, maxHp: 100 }],
      aliens: [
        { alive: true, state: 'dormant', x: 11, y: 0 },          // asleep: not counted
        { alive: false, state: 'hunt', x: 12, y: 0 },            // dead: not counted
        { alive: true, state: 'hunt', x: 30, y: 0 },             // 20 m
        { alive: true, state: 'rise', x: 10, y: 8, royal: true }, // the queen, a deck down: 16 m
      ],
      director: { horde: { phase: 'warn' }, heat: 12 },
    };
    const s = snapshot(world, { fightAt: 5, wakeAt: 2, now: 9 });
    expect(s.status).toBe('playing');
    expect(s.near).toBeCloseTo(16, 5);
    expect(s.awake).toBe(2);
    expect(s.boss).toBe(true);
    expect(s.fight).toBe(4);
    expect(s.woke).toBe(7);
    expect(s.hp).toBeCloseTo(0.75, 5);
    expect(s.down).toBe(2);
    expect(s.horde).toBe(true);
    expect(s.uplink).toBe(false);
    expect(s.heat).toBe(12);
    expect(musicState(s)).toBe('boss');
    // No world, or no run yet: nothing to read.
    expect(snapshot(null).status).toBe('menu');
    expect(snapshot({ status: 'menu' }).near).toBe(Infinity);
  });
});

describe('the writing', () => {
  it('has a tempo, levels and chords for every state, on the layers that exist', () => {
    for (const st of STATES) {
      expect(MUSIC.BPM[st], st).toBeGreaterThan(40);
      expect(LEVELS[st], st).toBeDefined();
      expect(CHORDS[st], st).toBeDefined();
      for (const l of Object.keys(LEVELS[st])) expect(LAYERS, `${st}.${l}`).toContain(l);
      for (const [chord, bars] of CHORDS[st]) { expect(chord.length).toBeGreaterThanOrEqual(2); expect(bars).toBeGreaterThan(0); for (const n of chord) expect(Math.abs(n)).toBeLessThanOrEqual(12); }
    }
    expect(LEVELS.off).toEqual({});
    expect(hz(0)).toBeCloseTo(MUSIC.ROOT, 5);
    expect(hz(12)).toBeCloseTo(MUSIC.ROOT * 2, 5);
  });

  it('loops each progression, bar by bar', () => {
    const prog = CHORDS.calm;
    const len = prog.reduce((n, [, b]) => n + b, 0);
    expect(chordAt('calm', 0)).toEqual(prog[0][0]);
    expect(chordAt('calm', 4)).toEqual(prog[1][0]);
    expect(chordAt('calm', len)).toEqual(prog[0][0]);
    expect(chordAt('calm', -1)).toEqual(prog.at(-1)[0]);
    expect(chordAt('won', 4)).toEqual([0, 4, 7]); // the major, at last
  });

  it('plays the same bar the same way, and only the fights have drums and bass', () => {
    expect(hash(3, 1)).toBe(hash(3, 1));
    expect(hash(3, 1)).not.toBe(hash(4, 1));
    for (let bar = 0; bar < 8; bar++) {
      expect(drumPattern('combat', bar)).toEqual(drumPattern('combat', bar));
      expect(bassPattern('boss', bar)).toEqual(bassPattern('boss', bar));
    }
    for (const st of ['off', 'calm', 'tense', 'won', 'lost']) {
      expect(drumPattern(st, 2).every((hits) => hits.length === 0), st).toBe(true);
      expect(bassPattern(st, 2).every((n) => n === null), st).toBe(true);
      expect(stabSteps(st, 2), st).toEqual([]);
    }
  });

  it('drives combat on the beat and the boss in half time', () => {
    const combat = drumPattern('combat', 5);
    const hits = (steps, kind) => steps.map((s, i) => (s.some(([h]) => h === kind) ? i : -1)).filter((i) => i >= 0);
    expect(hits(combat, 'k')).toEqual(expect.arrayContaining([0, 4, 8, 12]));
    expect(hits(combat, 's')).toEqual(expect.arrayContaining([4, 12]));
    expect(hits(combat, 'h').length).toBeGreaterThanOrEqual(8);
    expect(hits(combat, 't')).toEqual([]);
    const boss = drumPattern('boss', 5);
    expect(hits(boss, 't')).toEqual(expect.arrayContaining([0, 3, 6, 10]));
    expect(hits(boss, 's')).toContain(8);
    expect(hits(drumPattern('boss', 3), 's').length).toBeGreaterThan(hits(boss, 's').length); // the fill every fourth bar
    const bass = bassPattern('combat', 5);
    expect(bass.filter((n) => n !== null).length).toBeGreaterThanOrEqual(8);
    expect(bass[0]).toBe(0);
    expect(bassPattern('boss', 5).every((n) => n !== null)).toBe(true);
    expect(stabSteps('combat', 0)).toEqual([0, 10]);
    expect(stabSteps('boss', 1).length).toBe(3);
  });

  it('plays the lone motif every other calm bar, inside the bar and up in the register', () => {
    expect(motifPhrase('calm', 1)).toBeNull();
    expect(motifPhrase('combat', 0)).toBeNull();
    for (const st of ['calm', 'tense']) {
      for (let bar = 0; bar < 8; bar += 2) {
        const phrase = motifPhrase(st, bar);
        expect(phrase.length).toBeGreaterThanOrEqual(2);
        let last = -1;
        for (const [step, semi] of phrase) { expect(step).toBeGreaterThan(last); expect(step).toBeLessThan(16); expect(semi).toBeGreaterThanOrEqual(12); last = step; }
      }
    }
    expect(motifPhrase('won', 0).map(([, s]) => s)).toEqual([12, 16, 19, 24]); // rising
  });
});

describe('the scheduler', () => {
  it('writes the beats ahead of the clock, bars counting, nothing when off', () => {
    const ctx = fakeCtx();
    const sc = new Score(ctx, ctx.destination);
    expect(sc.state).toBe('off');
    const built = ctx.started.length; // the pad, cluster and choir voices run from the start
    sc.scheduleUntil(2);
    expect(ctx.started.length).toBe(built); // off: no notes, though the beats pass
    expect(sc.beatAt).toBeGreaterThanOrEqual(2);
    sc.set('combat', 0.8, 2);
    expect(sc.state).toBe('combat');
    sc.scheduleUntil(4);
    const notes = ctx.started.slice(built);
    expect(notes.length).toBeGreaterThan(20);
    for (const [, t] of notes) { expect(t).toBeGreaterThanOrEqual(2); expect(t).toBeLessThan(4.6); }
    const spb = 60 / MUSIC.BPM.combat;
    expect(sc.beatAt).toBeGreaterThanOrEqual(4);
    expect(sc.beatAt).toBeLessThan(4 + spb);
    expect(sc.bar).toBe(Math.floor(sc.beat / 4));
  });

  it('picks up on a fresh beat after a pause instead of playing the backlog', () => {
    const ctx = fakeCtx();
    const sc = new Score(ctx, ctx.destination);
    sc.set('calm', 0.2, 0);
    sc.scheduleUntil(1);
    ctx.currentTime = 30; // the tab was hidden
    const before = ctx.started.length;
    sc.scheduleUntil(30.5);
    for (const [, t] of ctx.started.slice(before)) expect(t).toBeGreaterThanOrEqual(30);
    expect(sc.beatAt).toBeGreaterThanOrEqual(30.5);
  });

  it('changes state on the levels at once and the patterns on the next beat, and a horde fires one riser', () => {
    const ctx = fakeCtx();
    const sc = new Score(ctx, ctx.destination);
    sc.set('calm', 0.1, 0);
    sc.scheduleUntil(1);
    sc.set('tense', 0.5, 1, { horde: true });
    expect(sc.state).toBe('tense');
    expect(sc.bar).toBe(0); // bars count from the state's start
    const risers = () => ctx.started.filter(([k, t]) => k === 'noise' && t === 1).length;
    expect(risers()).toBe(1);
    sc.set('tense', 0.5, 1.5, { horde: true }); // still on: no second riser
    expect(risers()).toBe(1);
    sc.set('tense', 0.5, 2, { horde: false });
    sc.set('combat', 0.9, 2.5, { horde: true }); // a new one
    expect(ctx.started.filter(([k, t]) => k === 'noise' && t === 2.5).length).toBe(1);
    sc.scheduleUntil(4);
    sc.set('won', 0.5, 4);
    sc.scheduleUntil(6);
    expect(sc.state).toBe('won');
    sc.stop();
    expect(sc.state).toBe('off');
  });
});
