// The praetorian: the queen's guard, the guard ship's boss (core/config.js ALIEN_TYPES.praetorian /
// PRAETORIAN, sim/alien.js guardCharge / chargeStep, sim/world.js plateDamage). Armoured in front,
// it charges down the hall it holds and stuns itself on the bulkhead at the end; its contract
// (gen/contracts.js 'praetorian'), its hall (gen/populate.js placePraetorian), the sector's guard
// ship (meta/sector.js), its bounty and crest, the score's boss state, and its own art.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ALIEN_TYPES, PRAETORIAN } from '../src/core/config.js';
import { Rng } from '../src/core/rng.js';
import { CONTRACTS, contractFor } from '../src/gen/contracts.js';
import { generateLevel } from '../src/gen/level.js';
import { walkLimits } from '../src/gen/layout.js';
import { guardHall } from '../src/gen/populate.js';
import { RELICS } from '../src/meta/relics.js';
import { makeOffer } from '../src/meta/ships.js';
import { makeSector, nodeOffer } from '../src/meta/sector.js';
import { initPhysics } from '../src/physics/physics.js';
import { wake } from '../src/sim/alien.js';
import { makeAlien } from '../src/sim/entities.js';
import { World } from '../src/sim/world.js';
import { intensity, musicState, snapshot } from '../src/audio/music.js';
import { newRecord, recordRun } from '../src/meta/record.js';

beforeAll(async () => { await initPhysics(); });

const glbJson = (path) => { const b = readFileSync(path); return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()); };
const manifest = JSON.parse(readFileSync('public/assets/models/manifest.json', 'utf8'));

/** A guard ship's level with the squad lined up in the praetorian's hall, `gap` metres from it, and the guard awake. */
function arena(seed = 'FRT-A1', gap = 14) {
  const L = generateLevel(seed, { mods: { boss: 'praetorian' }, contract: 'praetorian' });
  const w = new World(L, { autoplay: true, god: false });
  const p = w.aliens.find((a) => a.guard);
  const room = L.rooms[p.room];
  const [wl, wr] = walkLimits(room);
  for (const a of w.aliens) if (a !== p && a.room === p.room) { a.alive = false; a.hp = 0; } // its escort out of the way
  p.x = wr - 2;
  p.facing = -1;
  w.marines.forEach((m, i) => { m.room = room.id; m.y = room.y0; m.x = Math.max(wl + 1, p.x - gap - i * 0.8); m.mode = 'walk'; });
  wake(w, p, 'test');
  const seen = {};
  for (const ev of ['praetorian-roar', 'praetorian-charge', 'praetorian-hit', 'praetorian-stunned', 'praetorian-winded', 'plate-cracked', 'guard-dead', 'door-destroyed']) {
    w.on(ev, () => { seen[ev] = (seen[ev] ?? 0) + 1; });
  }
  return { L, w, p, room, wl, wr, seen };
}

const run = (w, secs, each = null) => { for (let i = 0; i < Math.round(secs * 60); i++) { w.step(1 / 60); each?.(); } };

describe('the praetorian', () => {
  it('is a deck-bound heavy of the alien family with its own art, plates and a charge', () => {
    const T = ALIEN_TYPES.praetorian;
    expect(T).toMatchObject({ guard: true, model: 'praetorian', modelScale: 1.9, leap: 0, climb: 0, weight: 0, deep: 0 });
    expect(T.force).toBeGreaterThanOrEqual(2); // a door comes off its rails
    const p = makeAlien(new Rng('P', 'x'), 0, 0, 0, 'dormant', { type: 'praetorian' });
    expect(p).toMatchObject({ type: 'praetorian', guard: true, plates: PRAETORIAN.PLATES, plateHurt: 0, charge: null, stun: null, royal: false, births: false });
    expect(p.height).toBeCloseTo(1.5 * T.scale);
    const d = makeAlien(new Rng('P', 'x'), 0, 0, 0, 'dormant', { type: 'drone' });
    expect(d.guard).toBe(false);
    expect(d.plates).toBe(0);
  });

  it('the guard ship: its contract, the longest hall aboard for it, and the goal on the hall', () => {
    expect(CONTRACTS.praetorian).toMatchObject({ boss: 'praetorian', extract: true, weight: 0 });
    expect(contractFor('AB123', { boss: 'praetorian' }).kind).toBe('praetorian');
    expect(contractFor('AB123', { boss: true }).kind).toBe('queen');
    expect(contractFor('AB123', { want: 'praetorian' }).kind).not.toBe('praetorian'); // never by name alone
    const L = generateLevel('FRT-A1', { mods: { boss: 'praetorian' }, contract: 'praetorian' });
    expect(L.contract.kind).toBe('praetorian');
    expect(L.boss.kind).toBe('praetorian');
    const spawns = L.spawns.aliens.filter((a) => a.type === 'praetorian');
    expect(spawns.length).toBe(1);
    expect(spawns[0].room).toBe(L.boss.room);
    expect(spawns[0].surface).toBe('floor');
    const hall = L.rooms[L.boss.room];
    expect(hall).toBe(guardHall(L));
    expect(hall.guard).toBe(true);
    expect(hall.x1 - hall.x0).toBeGreaterThanOrEqual(18); // room for the charge
    expect(hall.dist).toBeGreaterThanOrEqual(3);          // not by the airlock
    // The queen's hulk is unchanged, and carries her kind.
    const Q = generateLevel('QN1', { mods: { boss: true } });
    expect(Q.boss.kind).toBe('queen');
    expect(Q.spawns.aliens.some((a) => a.type === 'praetorian')).toBe(false);
    const w = new World(L, { params: { god: true } });
    expect(w.contract.goal()).toMatchObject({ kind: 'praetorian', room: L.boss.room, x: L.boss.x });
    expect(w.contract.describe().title).toBe('KILL THE PRAETORIAN.');
  });

  it('a plain ship never has one', () => {
    for (const seed of ['FRT-A1', 'CRV-A1', 'LNR-A1', 'STN-A1', 'A1', 'G7']) {
      const L = generateLevel(seed, { mods: {} });
      expect(L.spawns.aliens.some((a) => a.type === 'praetorian')).toBe(false);
      expect(L.boss).toBeUndefined();
    }
  });

  it('roars, charges the squad down the hall, runs down whoever is on its line and stuns itself on the bulkhead', () => {
    const { w, p, wl, seen } = arena('FRT-A1', 14);
    const states = [];
    let stunnedAt = null;
    w.on('praetorian-stunned', ({ alien }) => { stunnedAt = alien.x; });
    run(w, 6, () => { if (states.at(-1) !== p.state) states.push(p.state); });
    expect(states.slice(0, 4)).toEqual(['hunt', 'windup', 'charge', 'stun']);
    expect(seen['praetorian-roar']).toBe(1);
    expect(seen['praetorian-charge']).toBe(1);
    expect(seen['praetorian-stunned']).toBe(1);
    expect(seen['praetorian-hit']).toBeGreaterThanOrEqual(1); // the squad was on its line
    expect(w.marines.some((m) => m.hp < m.maxHp)).toBe(true);
    // Stunned: it stopped at the bulkhead, dazed for PRAETORIAN.STUN, then hunts again with the charge cooling.
    expect(stunnedAt).toBeCloseTo(wl, 1);
    const { w: w2, p: p2 } = arena('FRT-A1', 14);
    run(w2, 1.5);
    expect(p2.state).toBe('charge');
    run(w2, 1.5);
    expect(p2.state).toBe('stun');
    expect(p2.anim).toBe('stun');
    run(w2, PRAETORIAN.STUN + 0.1);
    expect(p2.state).not.toBe('stun');
    expect(p2.chargeCool).toBeGreaterThan(0);
  });

  it('never charges at a man within reach, up close it claws like the rest', () => {
    const { w, p, seen } = arena('FRT-A1', 3);
    run(w, 3);
    expect(seen['praetorian-roar']).toBeUndefined();
    expect(['hunt', 'attack']).toContain(p.state);
  });

  it('its plates take three quarters of a hit from the front until they crack; behind, a blast or a stun gets through whole', () => {
    const { w, p } = arena('FRT-A1', 14);
    p.state = 'hunt';
    p.facing = -1; // looking down -x: a round travelling +x hits its front
    const m = w.squad.leader;
    const cracked = [];
    w.on('plate-cracked', ({ left }) => cracked.push(left));
    const hits = [];
    w.on('hit', (e) => { if (e.entity === p) hits.push(e); });
    let hp = p.hp;
    w.damage(p, 100, m, { x: p.x, y: p.y + 1, dx: 1, dy: 0 });
    expect(hp - p.hp).toBeCloseTo(100 * PRAETORIAN.FRONT, 5);
    expect(hits.at(-1).plated).toBe(true);
    expect(p.plateHurt).toBeCloseTo(75, 5);
    hp = p.hp;
    w.damage(p, 100, m, { x: p.x, y: p.y + 1, dx: -1, dy: 0 }); // from behind
    expect(hp - p.hp).toBeCloseTo(100, 5);
    expect(hits.at(-1).plated).toBeUndefined();
    hp = p.hp;
    w.damage(p, 100, m, { x: p.x, y: p.y + 1, dx: 1, dy: 0, explosion: true });
    expect(hp - p.hp).toBeCloseTo(100, 5);
    expect(p.plates).toBe(PRAETORIAN.PLATES);
    // Enough on the front and the plates go, one by one, in order.
    for (let i = 0; i < 7; i++) w.damage(p, 100, m, { x: p.x, y: p.y + 1, dx: 1, dy: 0 });
    expect(cracked).toEqual([2, 1, 0]);
    expect(p.plates).toBe(0);
    hp = p.hp;
    w.damage(p, 50, m, { x: p.x, y: p.y + 1, dx: 1, dy: 0 });
    expect(hp - p.hp).toBeCloseTo(50, 5); // open
    // Stunned, the plates don't count even while they hold.
    const { w: w3, p: p3 } = arena('FRT-A1', 14);
    p3.state = 'stun'; p3.stun = { t: 0 }; p3.facing = -1;
    const hp3 = p3.hp;
    w3.damage(p3, 100, w3.squad.leader, { x: p3.x, y: p3.y + 1, dx: 1, dy: 0 });
    expect(hp3 - p3.hp).toBeCloseTo(100, 5);
    expect(p3.plates).toBe(PRAETORIAN.PLATES);
    // Suppressing fire doesn't pin it.
    expect(p3.suppressT).toBe(0);
  });

  it('dead, it pays the bounty, drops its crest and sends the squad home', () => {
    const { w, p, seen } = arena('FRT-A1', 14);
    p.state = 'hunt';
    const credits = w.credits;
    w.damage(p, 5000, w.squad.leader, { x: p.x, y: p.y + 1, dx: -1, dy: 0 });
    expect(p.alive).toBe(false);
    expect(seen['guard-dead']).toBe(1);
    expect(w.credits - credits).toBe(PRAETORIAN.BONUS);
    expect(w.relics.has('praetorian_crest')).toBe(true);
    expect(w.relicsFound).toContain('praetorian_crest');
    expect(RELICS.praetorian_crest.weight).toBe(0); // never in a cache
    expect(w.contract.phase).toBe('return');
    expect(w.contract.describe().title).toBe('THE PRAETORIAN IS DEAD.');
    expect(w.contract.goal().kind).toBe('extract');
    // The crest: a fifth off every claw the squad takes.
    const d = w.aliens.find((a) => !a.guard) ?? makeAlien(new Rng('P', 'd'), 0, 0, 0, 'hunt');
    const m = w.squad.leader;
    const hp = m.hp;
    d.room = m.room; d.x = m.x + 1; d.y = m.y; d.alive = true; d.state = 'attack'; d.facing = -1;
    w.alienStrike(d, m);
    const taken = hp - m.hp;
    expect(taken).toBeGreaterThan(0);
    expect(taken).toBeLessThanOrEqual(d.damage[1] * 0.8 + 1e-9);
  });

  it('the score treats it as a boss; the record counts it', () => {
    const world = {
      status: 'playing', squad: { leader: { x: 0, y: 0 } }, marines: [{ alive: true, hp: 80, maxHp: 100, down: false }],
      aliens: [{ alive: true, state: 'hunt', x: 10, y: 0, guard: true }],
    };
    const s = snapshot(world, { fightAt: -Infinity, wakeAt: 0, now: 1 });
    expect(s.boss).toBe(true);
    expect(musicState(s)).toBe('boss');
    expect(intensity(s)).toBeGreaterThanOrEqual(0.7);
    const r = newRecord();
    recordRun(r, { status: 'won', time: 300, kills: 5, troopers: [], contract: { kind: 'praetorian', done: true }, journal: [] }, {});
    expect(r.praetorians).toBe(1);
    expect(r.queens).toBe(0);
  });

  it('the sector has one guard ship, in the middle column, with its contract and its name on the map', () => {
    const s = makeSector('kestrel');
    const guards = s.nodes.filter((n) => n.guard);
    expect(guards.length).toBe(1);
    const g = guards[0];
    expect(g.col).toBe(Math.floor(s.cols / 2));
    expect(g.boss).toBe(false);
    expect(g.contract.kind).toBe('praetorian');
    expect(g.mods.boss).toBe('praetorian');
    expect(g.modifiers).not.toContain('hive');
    expect(nodeOffer(s, g.id, 2).name.startsWith('Guard ship ')).toBe(true);
    expect(s.nodes.filter((n) => n.contract.kind === 'praetorian').length).toBe(1);
    const o = makeOffer(new Rng('offer', 'x'), 'freighter', 'AB125', { boss: 'praetorian', twists: 1 });
    expect(o.mods.boss).toBe('praetorian');
    expect(o.modifiers.length).toBe(1);
    const L = generateLevel(g.seed, { mods: g.mods, contract: g.contract.kind, threat: 2 });
    expect(L.contract.kind).toBe('praetorian');
    expect(L.spawns.aliens.filter((a) => a.type === 'praetorian').length).toBe(1);
  });
});

describe('the praetorian\'s art', () => {
  it('is in the manifest with its clips, sockets and bounds at the drone\'s size (drawn at 1.9)', () => {
    const m = manifest.models.praetorian;
    expect(m).toBeTruthy();
    expect(m.file).toBe('praetorian.glb');
    expect(m.clips.map((c) => c.name)).toEqual(['idle', 'lurk', 'skitter', 'charge', 'roar', 'stun', 'attack', 'hit', 'die']);
    expect(m.clips.find((c) => c.name === 'skitter').speed).toBeGreaterThan(1);
    expect(m.clips.find((c) => c.name === 'charge').speed).toBeGreaterThan(m.clips.find((c) => c.name === 'skitter').speed);
    expect(m.clips.find((c) => c.name === 'roar').duration).toBeCloseTo(PRAETORIAN.WINDUP, 1);
    for (const c of m.clips) expect(c.loop).toBe(!['roar', 'hit', 'die'].includes(c.name));
    expect(m.sockets).toEqual(['socket_head', 'socket_mouth']);
    const h = m.bounds.max[1] - m.bounds.min[1];
    expect(h).toBeGreaterThan(1.3);
    expect(h).toBeLessThan(2.1);
    expect(m.bounds.min[1]).toBeGreaterThan(-0.05); // feet and knuckles on the deck
  });

  it('the file carries every clip and socket, vertex colours, one skin, and stays in budget', () => {
    const gltf = glbJson('public/assets/models/praetorian.glb');
    const anims = gltf.animations.map((a) => a.name);
    for (const c of manifest.models.praetorian.clips) expect(anims).toContain(c.name);
    const nodes = new Set(gltf.nodes.map((n) => n.name));
    for (const s of manifest.models.praetorian.sockets) expect(nodes.has(s)).toBe(true);
    for (const b of ['hips', 'chest', 'head', 'jaw', 'tail3', 'thigh.L', 'toe.R', 'sc_up.L', 'blade.R', 'hand.L']) expect(nodes.has(b)).toBe(true);
    expect(gltf.skins.length).toBe(1);
    const prims = gltf.meshes.flatMap((m) => m.primitives);
    expect(prims.every((p) => p.attributes.COLOR_0 !== undefined)).toBe(true);
    const tris = prims.reduce((s, p) => s + gltf.accessors[p.indices].count / 3, 0);
    expect(tris).toBeLessThanOrEqual(12000);
    expect(gltf.materials.map((m) => m.name).sort()).toEqual(['M_Base', 'M_Glow']);
  });
});
