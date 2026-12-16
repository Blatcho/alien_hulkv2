// The husk: one of the crew, infected (config ALIEN_TYPES.husk / HUSK, sim/alien.js). It lies
// among the dead on the ships whose story has it (gen/stories.js, gen/populate.js placeHusks) and
// gets up when someone comes to it, it's shot, or a blast or a scream goes off; sharp eyes may tell
// it from a corpse first. It never climbs, leaps or takes the vents, shrugs off suppressing fire,
// and bursts when it dies: spores on anyone close, a noise that wakes the deck (world.burst).
import { beforeAll, describe, expect, it } from 'vitest';
import { ALIEN_TYPES, HUSK, ROE } from '../src/core/config.js';
import { Rng } from '../src/core/rng.js';
import { CLASS_KEYS, seedCode } from '../src/gen/classes.js';
import { walkLimits } from '../src/gen/layout.js';
import { generateLevel } from '../src/gen/level.js';
import { PROPS } from '../src/gen/templates.js';
import { STORIES } from '../src/gen/stories.js';
import { initPhysics } from '../src/physics/physics.js';
import { roeAllows } from '../src/sim/combat.js';
import { DEFAULT_DOCTRINE } from '../src/sim/doctrine.js';
import { makeAlien, pickAlienType } from '../src/sim/entities.js';
import { World } from '../src/sim/world.js';

const STEP = 1 / 60;
beforeAll(async () => { await initPhysics(); });
const run = (w, s) => { for (let i = 0; i < s * 60 && w.status === 'playing'; i++) w.step(STEP); };
function until(w, pred, s) {
  for (let i = 0; i < s * 60 && w.status === 'playing'; i++) { w.step(STEP); if (pred()) return true; }
  return false;
}
/** A ship with nothing hunting on it, stepped once (the physics answers no query before). */
function calm(ship, opts = {}) {
  const w = new World(typeof ship === 'string' ? generateLevel(ship) : ship, { params: { god: true }, ...opts });
  for (const a of w.aliens) { a.alive = false; w.physics.removeHitbox(a); }
  w.reserve = 0;
  w.director.hordeSize = 0;
  w.step(STEP);
  return w;
}
/** Manual orders: the squad holds where it stands until it's sent somewhere. */
const PARKED = { doctrine: { ...DEFAULT_DOCTRINE, route: 'manual' } };
/** A husk put down on the deck `dx` metres from the point man, lying dead to the world. */
function layHusk(w, dx, state = 'dormant') {
  const m = w.squad.leader;
  return w.addAlien(makeAlien(new Rng('T', 'husk'), m.x + dx, m.y, m.room, state, { type: 'husk' }));
}
const seeds = [...Array.from({ length: 30 }, (_, i) => `HK${i}`), ...CLASS_KEYS.map((k) => seedCode(k, 'HK')), 'A1', 'LNR-A1', 'FL0'];

describe('the husk', () => {
  it('is a slow, tough, earthbound breed of its own, never rolled at random', () => {
    const rng = new Rng('T', 't');
    const h = makeAlien(rng, 0, 0, 0, 'dormant', { type: 'husk' });
    const d = makeAlien(rng, 0, 0, 0, 'dormant', { type: 'drone' });
    expect(h.husk).toBe(true);
    expect(d.husk).toBe(false);
    expect(h.model).toBe('husk');
    expect(h.modelScale).toBe(1);
    expect(h.hp).toBeGreaterThan(d.hp * 2);
    expect(h.speed).toBeLessThan(d.speed * 0.5);
    expect(h.climbs).toBe(0);
    expect(h.leapRange).toBe(0);
    expect(h.staggerMul).toBeLessThan(0.5);
    expect(h.flees).toBe(0);
    expect(h.drags).toBe(0);
    expect(ALIEN_TYPES.husk.weight + ALIEN_TYPES.husk.deep).toBe(0);
    for (const depth of [0, 0.5, 1, 1.4]) {
      const r = new Rng('HUSKROLL', String(depth));
      for (let i = 0; i < 1500; i++) expect(pickAlienType(r, depth)).not.toBe('husk');
    }
  });

  it('lies among the dead only on the ships whose story has the infected aboard, on the deck, out of the nests, clear of each other', () => {
    let ships = 0;
    let husks = 0;
    for (const s of seeds) {
      const L = generateLevel(s);
      const story = STORIES[L.story.key] ?? L.story;
      const mine = L.spawns.aliens.filter((a) => a.type === 'husk');
      expect(L.husks).toBe(mine.length);
      if (!story.husks) { expect(mine.length).toBe(0); continue; }
      ships++;
      husks += mine.length;
      expect(mine.length).toBeLessThanOrEqual(story.husks[1] + 1);
      expect(L.hostiles.total).toBe(L.hostiles.dormant + L.hostiles.reserve + L.horde.size);
      for (const h of mine) {
        const room = L.rooms[h.room];
        expect(h.state).toBe('dormant');
        expect(h.surface).toBe('floor');
        expect(h.y).toBe(room.y0);
        expect(room.exterior).toBeFalsy();
        expect(room.nest).toBeFalsy();
        expect(['airlock', 'cockpit']).not.toContain(room.type);
        expect(room.dist).toBeGreaterThanOrEqual(2);
        const [wl, wr] = walkLimits(room);
        expect(h.x).toBeGreaterThan(wl);
        expect(h.x).toBeLessThan(wr);
        for (const o of mine) if (o !== h && o.room === h.room) expect(Math.abs(o.x - h.x)).toBeGreaterThanOrEqual(PROPS.body.w + 0.6);
      }
    }
    expect(ships).toBeGreaterThan(5);
    expect(husks).toBeGreaterThan(ships); // more than one apiece, mostly
  });

  it('the goldens of the ships without the infected are untouched: a mutiny ship generates exactly as before', () => {
    // (tests/determinism.test.js pins the replay; here the husk stream is never drawn on such a ship)
    const L = generateLevel('CRV-A1');
    expect(L.story.key).toBe('mutiny');
    expect(L.husks).toBe(0);
    expect(L.spawns.aliens.some((a) => a.type === 'husk')).toBe(false);
  });

  it('plays dead: sight and footsteps at a distance leave it; a man coming to it brings it up off the deck, slowly, then it hunts', () => {
    const w = calm('A1', PARKED);
    const lead = w.squad.leader;
    w.hive.chance = () => false; // (nobody sees through it: that look is its own test below)
    const far = layHusk(w, 6 * lead.facing);
    const wakes = [];
    w.on('alien-wake', ({ alien, reason }) => wakes.push([alien, reason]));
    run(w, 3);
    expect(far.state).toBe('dormant');
    expect(far.anim).toBe('lurk');
    expect(wakes.length).toBe(0);
    const near = layHusk(w, 1.2 * lead.facing);
    near.hp = near.maxHp = 1e6; // (it would be shot dead getting up: the squad is on top of it)
    w.updateVisibility(); // (laid at his feet mid-step: in plain sight before it stirs)
    expect(until(w, () => near.state !== 'dormant', 1)).toBe(true);
    expect(near.state).toBe('rise');
    expect(near.anim).toBe('rise');
    expect(wakes).toEqual([[near, 'close']]);
    expect(far.state).toBe('dormant'); // the one further off lies on
    const t0 = w.time;
    expect(until(w, () => near.state !== 'rise', 3)).toBe(true);
    expect(['hunt', 'attack']).toContain(near.state);
    expect(w.time - t0).toBeGreaterThan(HUSK.RISE - 0.1);
    expect(w.time - t0).toBeLessThan(HUSK.RISE + 0.1);
    expect(w.journal.entries.some((e) => /dead gets up/.test(e.text))).toBe(true);
  });

  it('a shot gets it up, and keeps it coming: rounds pin everything else down, not a husk, and it barely staggers', () => {
    const w = calm('A1');
    const lead = w.squad.leader;
    const h = layHusk(w, 5 * lead.facing);
    const hit = { x: h.x, y: h.y + 1, dx: -lead.facing, dy: 0, stagger: 0.4 };
    w.damage(h, 10, lead, hit);
    expect(h.state).toBe('rise');
    expect(h.suppressT).toBe(0);
    expect(h.staggerT).toBeCloseTo(0.4 * ALIEN_TYPES.husk.stagger, 5);
    const d = w.addAlien(makeAlien(new Rng('T', 'd'), lead.x - 5 * lead.facing, lead.y, lead.room, 'hunt', { type: 'drone' }));
    w.damage(d, 10, lead, { ...hit, x: d.x });
    expect(d.suppressT).toBeGreaterThan(0);
    expect(d.staggerT).toBeCloseTo(0.4, 5);
  });

  it('nobody shoots a body: unknown, it passes under every fire discipline; seen through, it is a target where it lies and the squad opens up on it', () => {
    const w = calm('A1');
    const lead = w.squad.leader;
    const h = layHusk(w, 5 * lead.facing);
    const ctx = { attackedRecently: true };
    for (const roe of [ROE.CAUTIOUS, ROE.NORMAL, ROE.ALERT]) expect(roeAllows(roe, h, ctx)).toBe(false);
    h.known = true;
    expect(roeAllows(ROE.NORMAL, h, ctx)).toBe(true);
    expect(roeAllows(ROE.ALERT, h, ctx)).toBe(true);
    expect(roeAllows(ROE.NORMAL, { ...h, known: false, state: 'hunt' }, ctx)).toBe(true); // up and walking: a hostile like any other
    // The look itself: the sharpest eyes, once per husk (the hive stream decides; here it's made certain).
    const w2 = calm('A1', { params: { god: true, roe: ROE.NORMAL } });
    const lead2 = w2.squad.leader;
    const spotted = [];
    w2.on('husk-spotted', ({ alien, marine }) => spotted.push([alien, marine]));
    w2.hive.chance = () => true;
    const h2 = layHusk(w2, 6 * lead2.facing);
    expect(until(w2, () => h2.checked, 2)).toBe(true);
    expect(h2.known).toBe(true);
    expect(spotted.length).toBe(1);
    expect(spotted[0][0]).toBe(h2);
    expect(w2.journal.entries.some((e) => /spots a husk/.test(e.text))).toBe(true);
    expect(until(w2, () => h2.hp < h2.maxHp, 6)).toBe(true); // shot where it lies
    expect(h2.state).not.toBe('dormant'); // and up for it
    // Missed: it lies on, unknown and unshot, with the squad's weapons down.
    const w3 = calm('A1', PARKED);
    w3.hive.chance = () => false;
    const h3 = layHusk(w3, 6 * w3.squad.leader.facing);
    expect(until(w3, () => h3.checked, 2)).toBe(true);
    run(w3, 3);
    expect(h3.known).toBe(false);
    expect(h3.state).toBe('dormant');
    expect(h3.hp).toBe(h3.maxHp);
    expect(w3.marines.every((m) => m.target !== h3)).toBe(true);
  });

  it('gets the second look a body gets - which is how it gets its chance', () => {
    const w = calm('A1');
    const lead = w.squad.leader;
    const h = layHusk(w, 4 * lead.facing);
    w.step(STEP);
    expect(h.visible).toBe(true);
    const poi = w.tactics.aware.candidates(lead).find((p) => p.e === h);
    expect(poi).toBeTruthy();
    expect(poi.kind).toBe('body');
    h.known = true;
    expect(w.tactics.aware.candidates(lead).some((p) => p.e === h)).toBe(false); // known, it's a target, not a thing to check
  });

  it('bursts when it dies: spores on whoever stands close (a wound, no blood), the deck wakes, the ship heats up', () => {
    const w = calm('A1', { params: { god: false } });
    const lead = w.squad.leader;
    const h = layHusk(w, 1.5 * lead.facing, 'hunt');
    const sleeper = w.addAlien(makeAlien(new Rng('T', 'd'), lead.x + 9 * lead.facing, lead.y, lead.room, 'dormant', { type: 'drone' }));
    const farAway = w.marines.find((m) => m !== lead && m.alive);
    farAway.x = lead.x - 8 * lead.facing;
    const hits = [];
    const bursts = [];
    w.on('hit', (e) => hits.push(e));
    w.on('husk-burst', (e) => bursts.push(e));
    const hp0 = lead.hp;
    const heat0 = w.director.heat;
    w.kill(h, lead);
    expect(bursts.length).toBe(1);
    expect(bursts[0].hit).toEqual([lead]);
    expect(bursts[0].woke).toBe(1);
    expect(lead.hp).toBe(hp0 - HUSK.BURST.DAMAGE);
    expect(farAway.hp).toBe(farAway.maxHp);
    expect(hits.filter((e) => e.entity === lead && e.spores)).toHaveLength(1);
    expect(sleeper.state).toBe('hunt'); // the noise brought it up
    expect(w.noises.some((n) => n.r === HUSK.BURST.NOISE)).toBe(true);
    expect(w.director.heat).toBeGreaterThan(heat0);
    expect(w.journal.entries.some((e) => /husk bursts: spores on/.test(e.text) && /deck stirs/.test(e.text))).toBe(true);
    // In god mode the spores are breathed and shrugged off.
    const g = calm('A1');
    const h2 = layHusk(g, 1 * g.squad.leader.facing, 'hunt');
    const hp1 = g.squad.leader.hp;
    g.kill(h2, g.squad.leader);
    expect(g.squad.leader.hp).toBe(hp1);
  });

  it('walks the ship like the crew did: never the vents, nor a one-way climb, and a blast or a scream brings it up like the rest', () => {
    const w = calm('A1', PARKED);
    const lead = w.squad.leader;
    // Up and hunting from the room the ship laid it in, two rooms off: it has to find its way.
    const spawn = w.level.spawns.aliens.find((a) => a.type === 'husk');
    const h = w.addAlien(makeAlien(new Rng('T', 'husk'), spawn.x, spawn.y, spawn.room, 'hunt', { type: 'husk' }));
    const seen = [];
    const orig = w.nav.route.bind(w.nav);
    w.nav.route = (a, b, o) => { if (o && 'vents' in o) seen.push(o.vents); return orig(a, b, o); }; // (the hunters' calls; the squad's own say nothing of vents)
    run(w, 6);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((v) => v === false)).toBe(true);
    expect(['hunt', 'attack']).toContain(h.state);
    expect(h.surface).toBe('floor');
    expect(h.room === spawn.room && Math.abs(h.x - spawn.x) < 0.5).toBe(false); // on its way
    // A blast next to a sleeping one.
    const s = layHusk(w, -5 * lead.facing);
    w.hazards.explode(s.x + 1.5, s.y + 0.6, null, { fire: false });
    expect(s.state).toBe('rise');
    // A scream over one.
    const s2 = layHusk(w, -8 * lead.facing);
    const screamer = w.addAlien(makeAlien(new Rng('T', 's'), s2.x + 2, s2.y, s2.room, 'hunt', { type: 'screamer' }));
    w.scream(screamer);
    expect(s2.state).toBe('rise');
  });

  it('on a ship with the infected aboard, a locker ambush may be one of the crew, and so may what is in a cryo pod', () => {
    const L = generateLevel('LNR-A1');
    expect(L.husks).toBeGreaterThan(0);
    const w = calm(L);
    const locker = w.level.rooms.flatMap((r) => r.props).find((p) => p.loot?.type === 'ambush');
    expect(locker).toBeTruthy();
    w.reserve = 3;
    w.hive.chance = () => true;
    const before = w.aliens.length;
    w.resolveLoot(locker, w.squad.leader);
    const out = w.aliens[before];
    expect(w.aliens.length).toBe(before + 1);
    expect(out.type).toBe('husk');
    expect(out.state).toBe('hunt');
    expect(w.reserve).toBe(2);
    const pod = w.level.rooms.flatMap((r) => r.props).find((p) => p.kind === 'cryopod' && p.pod === 'alien');
    expect(pod).toBeTruthy();
    expect(w.hatch(pod, 1, 'husk')).toBe(1);
    expect(w.aliens[before + 1].type).toBe('husk');
    // Elsewhere the lockers hold what they always did: no husk draw on a mutiny ship.
    const M = generateLevel('CRV-A1');
    const wm = calm(M);
    let drawn = 0;
    wm.hive.chance = () => { drawn++; return true; };
    const lk = wm.level.rooms.flatMap((r) => r.props).find((p) => p.loot?.type === 'ambush');
    if (lk) { wm.reserve = 2; wm.resolveLoot(lk, wm.squad.leader); expect(wm.aliens.at(-1).type).not.toBe('husk'); }
    expect(drawn).toBe(0);
  });

  it('an outbreak ship plays out: the squad meets the infected and the sim holds together', () => {
    const w = new World(generateLevel('A1'), { params: { autoplay: true, god: true } });
    expect(w.aliens.filter((a) => a.husk).length).toBe(w.level.husks);
    expect(w.lifesigns()).toBe(w.level.hostiles.total);
    const states = new Set();
    for (let i = 0; i < 240 * 60 && w.status === 'playing'; i++) { w.step(STEP); for (const a of w.aliens) if (a.husk) states.add(a.state); }
    expect(['playing', 'won']).toContain(w.status);
    for (const s of states) expect(['dormant', 'rise', 'hunt', 'attack', 'vault', 'smash']).toContain(s);
  });
});
