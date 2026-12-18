// The score (src/audio/music.js): what it plays for a ship's state, the patterns, and the
// scheduler - on a fake AudioContext, since vitest has none (and the browser check is
// tools/dev/score-render.mjs, which renders the states offline).
import { describe, expect, it } from 'vitest';
import { BREATH, CHORDS, CUES, DEFAULT_THEME, LAYERS, LEVELS, MUSIC, PULSES, STATES, Score, THEMES, VOICES, bassPattern, bossPhase, chordAt, drumPattern, hash, hz, intensity, motifPhrase, musicState, nestK, snapshot, stabSteps } from '../src/audio/music.js';
import { CLASS_KEYS } from '../src/gen/classes.js';

const calmShip = () => ({ status: 'playing', boss: false, bossHp: 1, near: Infinity, nest: Infinity, awake: 0, fight: 99, woke: 99, horde: false, uplink: false, hp: 1, down: 0, heat: 0, cls: null });

/** Enough of WebAudio for Score: nodes connect, params take automation, sources record when they start. */
function fakeCtx() {
  // A param remembers the last target it was given, so a test can see where a voice is gliding.
  const param = (value = 0) => ({ value, target: value, setValueAtTime(v) { this.value = v; return this; }, linearRampToValueAtTime(v) { this.target = v; return this; }, exponentialRampToValueAtTime(v) { this.target = v; return this; }, setTargetAtTime(v) { this.target = v; return this; }, cancelScheduledValues() { return this; } });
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

  it('holds combat after the last shot, falls back to tension while they are still awake, else to the aftermath, then calm', () => {
    expect(musicState({ ...calmShip(), awake: 1, near: 25, fight: MUSIC.HOLD - 1 })).toBe('combat');
    expect(musicState({ ...calmShip(), awake: 1, near: 25, fight: MUSIC.HOLD + 1 })).toBe('tense');
    expect(musicState({ ...calmShip(), fight: MUSIC.HOLD + 1, woke: 1 })).toBe('aftermath'); // the fight just ended: the aftermath, whatever woke during it
    expect(musicState({ ...calmShip(), fight: MUSIC.HOLD + MUSIC.AFTER - 1, woke: 99 })).toBe('aftermath');
    expect(musicState({ ...calmShip(), fight: MUSIC.HOLD + MUSIC.AFTER + 1, woke: MUSIC.WAKE - 1 })).toBe('tense');
    expect(musicState({ ...calmShip(), fight: MUSIC.HOLD + MUSIC.AFTER + 1, woke: MUSIC.WAKE + 1 })).toBe('calm');
    expect(musicState({ ...calmShip(), fight: MUSIC.HOLD + 1, horde: true })).toBe('tense'); // nothing settles while a horde is coming
  });

  it('ends with the ship: won, lost, the menu theme on a menu, nothing otherwise', () => {
    expect(musicState({ ...calmShip(), status: 'won', fight: 1 })).toBe('won');
    expect(musicState({ ...calmShip(), status: 'lost', boss: true, near: 2 })).toBe('lost');
    expect(musicState({ ...calmShip(), status: 'menu' })).toBe('menu');
    expect(musicState({ ...calmShip(), status: 'paused' })).toBe('off');
  });

  it('climbs the boss through its phases as it weakens, and plays harder for it', () => {
    const boss = (hp) => ({ ...calmShip(), boss: true, bossHp: hp, near: 10 });
    expect(bossPhase(calmShip())).toBe(0);
    expect(bossPhase(boss(1))).toBe(0);
    expect(bossPhase(boss(MUSIC.PHASES[0]))).toBe(1);
    expect(bossPhase(boss(MUSIC.PHASES[1]))).toBe(2);
    expect(bossPhase(boss(0.05))).toBe(2);
    expect(intensity(boss(0.2))).toBeGreaterThan(intensity(boss(0.9)));
    expect(intensity(boss(0))).toBe(1);
    expect(musicState(boss(0.3))).toBe('boss');
  });

  it('breathes near the sleepers: louder the closer, nothing a room away', () => {
    expect(nestK(calmShip())).toBe(0);
    expect(nestK({ ...calmShip(), nest: MUSIC.NEST + 1 })).toBe(0);
    expect(nestK({ ...calmShip(), nest: MUSIC.NEST / 2 })).toBeCloseTo(0.5, 5);
    expect(nestK({ ...calmShip(), nest: 0 })).toBe(1);
    expect(musicState({ ...calmShip(), nest: 1 })).toBe('calm'); // a sleeper is not a waking
    for (const st of ['calm', 'aftermath', 'tense']) expect(BREATH[st], st).toBeGreaterThan(0);
    for (const st of ['combat', 'boss', 'won', 'lost', 'menu', 'off']) expect(BREATH[st], st).toBeUndefined();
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
      level: { seed: 'RSV-A1B2C3' },
      aliens: [
        { alive: true, state: 'dormant', x: 11, y: 0 },          // asleep: not awake, but the nearest sleeper (1 m)
        { alive: true, state: 'dormant', x: 40, y: 0 },          // asleep, further
        { alive: false, state: 'hunt', x: 12, y: 0 },            // dead: not counted
        { alive: true, state: 'hunt', x: 30, y: 0 },             // 20 m
        { alive: true, state: 'rise', x: 10, y: 8, royal: true, hp: 300, maxHp: 1200 }, // the queen, a deck down: 16 m, a quarter left
      ],
      director: { horde: { phase: 'warn' }, heat: 12 },
    };
    const s = snapshot(world, { fightAt: 5, wakeAt: 2, now: 9 });
    expect(s.status).toBe('playing');
    expect(s.cls).toBe('research');
    expect(s.near).toBeCloseTo(16, 5);
    expect(s.nest).toBeCloseTo(1, 5);
    expect(s.awake).toBe(2);
    expect(s.boss).toBe(true);
    expect(s.bossHp).toBeCloseTo(0.25, 5);
    expect(bossPhase(s)).toBe(2);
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
    expect(snapshot({ status: 'menu' }).nest).toBe(Infinity);
    expect(snapshot({ status: 'playing', squad: { leader: { x: 0, y: 0 } }, aliens: [], marines: [] }).cls).toBeNull(); // a bare level: the hauler's theme
  });
});

describe('the themes', () => {
  it('has one per hull class, each in a key near D with a pulse and a voice the score can play', () => {
    expect(Object.keys(THEMES).sort()).toEqual([...CLASS_KEYS].sort());
    expect(THEMES[DEFAULT_THEME].root).toBe(0); // the hauler plays the score as written
    for (const [k, th] of Object.entries(THEMES)) {
      expect(th.label, k).toBeTruthy();
      expect(Math.abs(th.root), k).toBeLessThanOrEqual(5);
      expect(PULSES, k).toContain(th.pulse);
      expect(VOICES, k).toContain(th.voice);
      expect(th.hat, k).toBeGreaterThan(3000);
      expect(th.delay, k).toBeGreaterThan(0.2);
      expect(th.delay, k).toBeLessThan(0.8);
      expect(Math.abs(th.bpm), k).toBeLessThanOrEqual(10);
      expect(th.swing, k).toBeGreaterThanOrEqual(0);
      expect(th.swing, k).toBeLessThan(0.3);
      expect([1, 2, 6], k).toContain(th.cluster);
      for (const mood of ['calm', 'tense']) { expect(th.pool[mood].length, `${k}.${mood}`).toBeGreaterThanOrEqual(4); for (const n of th.pool[mood]) expect(n, `${k}.${mood}`).toBeGreaterThanOrEqual(12); }
    }
    // They do not all sound alike: more than one key, more than one pulse, more than one voice.
    expect(new Set(Object.values(THEMES).map((t) => t.root)).size).toBeGreaterThan(3);
    expect(new Set(Object.values(THEMES).map((t) => t.pulse)).size).toBeGreaterThan(2);
    expect(new Set(Object.values(THEMES).map((t) => t.voice)).size).toBeGreaterThan(3);
  });

  it('colours the writing: a Dorian lift, martial snares, heavy toms, the motif from its own pool', () => {
    expect(chordAt('calm', 8)).toEqual([-7, -4, 0]); // iv
    expect(chordAt('calm', 8, THEMES.liner)).toEqual([-7, -3, 0]); // IV
    expect(chordAt('calm', 0, THEMES.liner)).toEqual([0, 3, 7]); // the i stays minor
    const hits = (steps, kind) => steps.map((s, i) => (s.some(([h]) => h === kind) ? i : -1)).filter((i) => i >= 0);
    expect(hits(drumPattern('combat', 4, { martial: true }), 's')).toEqual(expect.arrayContaining([0, 4, 8, 12]));
    expect(hits(drumPattern('combat', 4), 's')).not.toContain(0);
    expect(hits(drumPattern('combat', 4, { heavy: true }), 't')).toEqual([0, 8]);
    expect(hits(drumPattern('combat', 4), 't')).toEqual([]);
    const notes = (th) => new Set(Array.from({ length: 12 }, (_, b) => motifPhrase('calm', b * 2, th)).flat().map(([, s]) => s));
    for (const n of notes(THEMES.research)) expect(THEMES.research.pool.calm).toContain(n);
    expect([...notes(THEMES.research)].some((n) => !THEMES.freighter.pool.calm.includes(n))).toBe(true); // the lab plays notes the hauler never does
  });

  it('presses the boss through its phases: fills every other bar, then every beat stabbed', () => {
    const hits = (steps, kind) => steps.map((s, i) => (s.some(([h]) => h === kind) ? i : -1)).filter((i) => i >= 0);
    expect(hits(drumPattern('boss', 5), 's')).toEqual([8]); // no fill on bar 5 as written
    expect(hits(drumPattern('boss', 5, { phase: 1 }), 's').length).toBeGreaterThan(1); // the fill, every other bar
    const flat = (p) => drumPattern('boss', 4, { phase: p }).reduce((n, s) => n + s.length, 0);
    expect(flat(2)).toBeGreaterThan(flat(0));
    expect(stabSteps('boss', 4, 2)).toEqual([0, 4, 6, 8, 12]);
    expect(stabSteps('boss', 4, 1)).toEqual(stabSteps('boss', 4));
  });
});

describe('the writing', () => {
  it('has a tempo, levels and chords for every state, on the layers that exist', () => {
    for (const st of STATES) {
      expect(MUSIC.BPM[st], st).toBeGreaterThan(40);
      expect(LEVELS[st], st).toBeDefined();
      expect(CHORDS[st], st).toBeDefined();
      for (const l of Object.keys(LEVELS[st])) { expect(LAYERS, `${st}.${l}`).toContain(l); expect(l, st).not.toBe('cue'); expect(l, st).not.toBe('breath'); } // the breath follows the nest, the cues play flat
      for (const [chord, bars] of CHORDS[st]) { expect(chord.length).toBeGreaterThanOrEqual(2); expect(bars).toBeGreaterThan(0); for (const n of chord) expect(Math.abs(n)).toBeLessThanOrEqual(12); }
    }
    expect(LEVELS.off).toEqual({});
    expect(LEVELS.aftermath.drums).toBeUndefined(); // the drums drop out
    expect(hz(0)).toBeCloseTo(MUSIC.ROOT, 5);
    expect(hz(12)).toBeCloseTo(MUSIC.ROOT * 2, 5);
    expect(hz(0, 100)).toBe(100);
    for (const [k, c] of Object.entries(CUES)) { expect(c.grid, k).toBeGreaterThanOrEqual(0); expect(c.text, k).toBeTruthy(); }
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
    for (const st of ['off', 'menu', 'calm', 'aftermath', 'tense', 'won', 'lost']) {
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
    expect(motifPhrase('aftermath', 0).map(([, s]) => s)).toEqual([24, 19, 15, 12]); // settling
    expect(motifPhrase('aftermath', 1)).toBeNull();
    expect(motifPhrase('aftermath', 2).length).toBe(3);
    expect(motifPhrase('aftermath', 4)).toBeNull();
    expect(motifPhrase('menu', 0).length).toBeGreaterThanOrEqual(2);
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

  it('plays the theme of the hull: the voices glide to its key, and the hauler\'s stands in for none', () => {
    const ctx = fakeCtx();
    const sc = new Score(ctx, ctx.destination);
    expect(sc.themeKey).toBe(DEFAULT_THEME);
    sc.set('calm', 0.2, 0, { cls: 'research' });
    expect(sc.themeKey).toBe('research');
    const r = THEMES.research.root;
    expect(sc.padVoices[0][0].frequency.target).toBeCloseTo(hz(sc.chord[0] + r), 5);
    expect(sc.choirVoices[2].frequency.target).toBeCloseTo(hz(sc.chord[2] + 24 + r), 5);
    expect(sc.clusterOsc[1].frequency.target).toBeCloseTo(hz(sc.chord[0] + 12 + THEMES.research.cluster + r), 5); // the lab's cluster is a major second
    expect(sc.motifDelay.delayTime.target).toBe(THEMES.research.delay);
    expect(sc.bpm()).toBe(MUSIC.BPM.calm + THEMES.research.bpm);
    sc.set('calm', 0.2, 1, { cls: null });
    expect(sc.themeKey).toBe(DEFAULT_THEME);
    sc.set('calm', 0.2, 2, { cls: 'no-such-hull' });
    expect(sc.themeKey).toBe(DEFAULT_THEME);
    sc.set('calm', 0.2, 3); // no class named: the theme stays
    expect(sc.themeKey).toBe(DEFAULT_THEME);
    const barge = new Score(ctx, ctx.destination, { theme: 'barge' });
    expect(barge.themeKey).toBe('barge');
    expect(barge.padVoices[0][0].frequency.value).toBeCloseTo(hz(THEMES.barge.root), 5);
    barge.set('combat', 0.7, 0);
    expect(barge.bpm()).toBe(MUSIC.BPM.combat + THEMES.barge.bpm);
  });

  it('presses the boss on: faster and louder in the choir with each phase, the breath with the nest', () => {
    const ctx = fakeCtx();
    const sc = new Score(ctx, ctx.destination);
    sc.set('boss', 0.8, 0);
    const slow = sc.bpm();
    const choir0 = sc.levels.choir;
    sc.set('boss', 0.8, 1, { phase: 2 });
    expect(sc.bpm()).toBeGreaterThan(slow);
    expect(sc.levels.choir).toBeGreaterThan(choir0);
    expect(sc.levels.breath).toBe(0); // nobody hears the walls in a fight
    sc.set('calm', 0.1, 2, { nest: 1 });
    expect(sc.levels.breath).toBeCloseTo(BREATH.calm, 5);
    sc.set('calm', 0.1, 3, { nest: 0.5 });
    expect(sc.levels.breath).toBeCloseTo(BREATH.calm * 0.5, 5);
    sc.set('calm', 0.1, 4, { nest: 0 });
    expect(sc.levels.breath).toBe(0);
  });

  it('lands a cue on the grid, plays none when off, and ducks under a blast', () => {
    const ctx = fakeCtx();
    const sc = new Score(ctx, ctx.destination);
    expect(sc.cue('find', 0)).toBeNull(); // off: nothing
    sc.set('calm', 0.2, 0);
    sc.scheduleUntil(1);
    const spb = 60 / MUSIC.BPM.calm;
    const before = ctx.started.length;
    const t = sc.cue('find', 0.3); // quantised to the next sixteenth
    expect(t).toBeGreaterThanOrEqual(0.3);
    expect(t).toBeLessThan(0.3 + spb / 4 + 0.01);
    expect(((t - sc.beatAt) / (spb / 4)) % 1).toBeCloseTo(0, 5);
    expect(ctx.started.length).toBeGreaterThan(before); // its notes are in the graph
    for (const [, at] of ctx.started.slice(before)) expect(at).toBeGreaterThanOrEqual(t);
    expect(sc.cue('down', 0.5)).toBe(0.5); // the moment it happens
    expect(sc.cue('no-such-cue', 0.5)).toBeNull();
    for (const k of Object.keys(CUES)) expect(sc.cue(k, 0.6), k).not.toBeNull();
    sc.duckGain.gain.target = 1;
    sc.duck(0.4, 1, 2);
    expect(sc.duckGain.gain.target).toBe(1); // back up at the end of the dip
    expect(sc.state).toBe('calm');
    sc.set('boss', 0.8, 3); // entering the boss state fires its cue
    expect(ctx.started.filter(([, at]) => at >= 3).length).toBeGreaterThan(4);
  });
});
