// Regressions from the engine pass (bugs found reading the code): each test pins a fix that
// would otherwise be easy to undo without noticing.
import { beforeAll, describe, expect, it } from 'vitest';
import { ALIEN } from '../src/core/config.js';
import { Rng } from '../src/core/rng.js';
import { generateLevel } from '../src/gen/level.js';
import { advanceSector, makeSector, reachable, sectorCleared } from '../src/meta/sector.js';
import { migrate, newProfile } from '../src/meta/profile.js';
import { walkLimits } from '../src/gen/layout.js';
import { initPhysics } from '../src/physics/physics.js';
import { heavy } from '../src/sim/alien.js';
import { makeAlien } from '../src/sim/entities.js';
import { World } from '../src/sim/world.js';

const STEP = 1 / 60;
beforeAll(async () => { await initPhysics(); });
const play = (seed, opts = {}) => new World(generateLevel(seed), { params: { autoplay: true, god: true, ...opts } });

describe('the sector front', () => {
  it('never swallows the boss hulk: lose every run and the last fight is still on', () => {
    const s = makeSector('kestrel');
    for (let i = 0; i < 12 && !sectorCleared(s); i++) {
      const r = reachable(s);
      expect(r.length).toBeGreaterThan(0);
      advanceSector(s, r[0].id, false); // a loss every time: the Kestrel stays, the front advances
    }
    expect(s.front).toBe(s.cols - 2);
    const r = reachable(s);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((n) => n.boss)).toBe(true);
    advanceSector(s, r[0].id, true);
    expect(sectorCleared(s)).toBe(true);
  });
});

describe('level generation', () => {
  it('finds a layout for a short hull on seeds the small size alone could not partition', () => {
    for (const seed of ['71XIRU', '1Q4YMF', 'NYQ3Q6']) {
      const L = generateLevel(seed, { mods: { shipSize: 'small', cls: 'barge' } });
      expect(L.rooms.length).toBeGreaterThan(8);
    }
  });

  it('puts the reactor core and the beacon site where the squad can walk in: not behind a lock or a weld', () => {
    const rng = new Rng('fixes', 'seeds');
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let i = 0; i < 40; i++) {
      const seed = Array.from({ length: 6 }, () => A[rng.int(0, A.length - 1)]).join('');
      for (const contract of ['reactor', 'beacon']) {
        const L = generateLevel(seed, { contract });
        const r = L.rooms[L.objective.room];
        expect(r.locked, `${seed} ${contract}`).toBeUndefined();
        expect(r.sealed, `${seed} ${contract}`).toBeUndefined();
      }
    }
  });
});

describe('noise', () => {
  it('wakes every sleeper in earshot, not the sixth that happened to be listening that tick', () => {
    const w = play('A1');
    const sleepers = w.aliens.filter((a) => a.alive && a.state === 'dormant');
    expect(sleepers.length).toBeGreaterThan(5);
    w.noise(w.squad.leader.x, w.squad.leader.y, 1000);
    for (let i = 0; i < 6; i++) w.step(STEP);
    expect(sleepers.filter((a) => a.state === 'dormant').length).toBe(0);
    expect(w.noises.length).toBeLessThanOrEqual(6 * 4); // (and they don't pile up)
  });
});

describe('the director', () => {
  it('announces no ambush when the ship has nothing left to send', () => {
    const w = play('A1');
    w.step(STEP);
    w.level.rooms[w.squad.leader.room].dist = 5; // (past the airlock's grace)
    w.reserve = 0;
    w.director.phase = 'build';
    w.director.timer = 0;
    let ambushes = 0;
    w.on('ambush', () => ambushes++);
    for (let i = 0; i < 5; i++) w.step(STEP);
    expect(ambushes).toBe(0);
  });
});

describe('a dry trooper', () => {
  it('does not hold a sleeper as a target - the squad would stand "engaged" for good', () => {
    // A cleared ship, the squad well inside it with floor ahead (as tests/kit.test.js sets its scenes).
    const w = play('A1');
    for (const o of [...w.aliens, ...w.critters]) { o.alive = false; w.physics.removeHitbox(o); }
    w.reserve = 0;
    w.shipEvents.list.length = 0;
    for (let i = 0; i < 45 * 60; i++) w.step(STEP);
    let lead = null;
    for (let i = 0; i < 60 * 240 && !lead; i++) {
      const sq = w.squad;
      const [wl, wr] = walkLimits(w.level.rooms[sq.leader.room]);
      const ahead = sq.heading > 0 ? wr - sq.leader.x : sq.leader.x - wl;
      if (ahead >= 9 && sq.leader.mode === 'walk' && sq.order.every((m) => m.room === sq.leader.room && m.mode === 'walk')) lead = sq.leader;
      else w.step(STEP);
    }
    expect(lead).toBeTruthy();
    const room = w.level.rooms[lead.room];
    const [wl, wr] = walkLimits(room);
    const a = w.addAlien(makeAlien(w.rng, Math.min(wr, Math.max(wl, lead.x + w.squad.heading * 8.5)), room.y0, room.id, 'dormant', { type: 'drone' }));
    a.hp = a.maxHp = 1e6; // (shot where it lies, it stays lying there)
    a.known = true; // (seen through: under the standing orders a known sleeper is shot where it lies)
    a.hear = 0.1; // (deaf to their steps, and its eyes shut - ALIEN.SIGHT below: only a round would wake it)
    const sight = ALIEN.SIGHT;
    ALIEN.SIGHT = 2;
    try {
      const taken = () => w.squad.order.some((m) => m.target === a);
      for (let i = 0; i < 120 && !taken(); i++) w.step(STEP);
      expect(taken()).toBe(true); // (with ammo they take it - and would shoot it, which wakes it)
      expect(a.state).toBe('dormant');
      for (const m of w.squad.order) { m.mag = 0; m.reserve = 0; m.reloadT = 0; }
      for (let i = 0; i < 90; i++) w.step(STEP);
      expect(a.state).toBe('dormant');
      expect(taken()).toBe(false);
      expect(w.squad.engaged).toBe(false);
    } finally { ALIEN.SIGHT = sight; }
  });
});

describe('the journal', () => {
  it('opens with the boarding line and names the encounters as the cards do', () => {
    const w = play('A1');
    expect(w.journal.entries[0].text).toMatch(/docked: boarding/);
    w.emit('pod-opened', { pod: 'alien' });
    expect(w.journal.entries.at(-1).text).toBe('Cryo pod opened: something hostile');
    w.emit('pod-opened', { pod: 'survivor' });
    expect(w.journal.entries.at(-1).text).toBe('Cryo pod opened: a survivor');
    w.emit('encounter', { kind: 'armoury', option: 'force-it', ok: true, marine: w.marines[0] });
    expect(w.journal.entries.at(-1).text).toMatch(/at the sealed locker: force it, done$/);
    w.emit('encounter', { kind: 'keydoor', option: 'cut', ok: false, marine: w.marines[0] });
    expect(w.journal.entries.at(-1).text).toMatch(/at the storeroom door: cut, failed$/);
  });
});

describe('heavy hostiles', () => {
  it('are the brute, the brood mother, the praetorian and the queen - one answer everywhere', () => {
    expect(heavy({ type: 'drone' })).toBe(false);
    expect(heavy({ type: 'brute' })).toBe(true);
    expect(heavy({ type: 'brood' })).toBe(true);
    expect(heavy({ type: 'praetorian', guard: true })).toBe(true);
    expect(heavy({ type: 'queen', royal: true })).toBe(true);
  });
});

describe('profiles', () => {
  it('migrate a v3 profile that lost its upgrades', () => {
    const p = newProfile('kestrel');
    delete p.upgrades;
    p.version = 3;
    const m = migrate(p);
    expect(m.upgrades.medbay).toBe(0);
    expect(m.upgrades.tracker).toBe(0);
  });
});
