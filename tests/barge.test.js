// The ore barge (gen/classes.js barge): a hull class with its own rooms and kit (ore holds under
// their hoppers, drill bays, a refinery), its own story, name and silhouette, and its own hazards
// (sim/hazards.js): crated mining charges, the biggest blast aboard any ship, and the ore dust
// that takes a whole hold with the first blast in it. It never comes of a bare seed: the sector
// offers barges, and the quick-play picker once the deed is done (meta/record.js).
import { beforeAll, describe, expect, it } from 'vitest';
import { DUST } from '../src/core/config.js';
import { Rng } from '../src/core/rng.js';
import { CLASS_KEYS, HULL_CLASSES, classFor, parseSeed, seedCode } from '../src/gen/classes.js';
import { generateLevel } from '../src/gen/level.js';
import { STORIES, storyFor } from '../src/gen/stories.js';
import { PROPS, ROOM_TYPES } from '../src/gen/templates.js';
import { GATED_HULLS, UNLOCKS, lockedHulls, newRecord, unlockedHulls } from '../src/meta/record.js';
import { makeSector } from '../src/meta/sector.js';
import { makeOffer } from '../src/meta/ships.js';
import { initPhysics } from '../src/physics/physics.js';
import { exteriorPieces } from '../src/render/exterior.js';
import { BLAST, barrelValue } from '../src/sim/hazards.js';
import { World } from '../src/sim/world.js';

const STEP = 1 / 60;
const SEEDS = Array.from({ length: 40 }, (_, i) => seedCode('barge', `B${i}`));
const OTHERS = CLASS_KEYS.filter((k) => k !== 'barge');
beforeAll(async () => { await initPhysics(); });

/** A barge with a room that passes `test`, and that room. */
function shipWith(test) {
  for (const s of SEEDS) {
    const L = generateLevel(s);
    const room = L.rooms.find((r) => !r.exterior && test(r, L));
    if (room) return { L, room };
  }
  throw new Error('no such barge');
}
/** A world with nothing hunting on it (the marines still mortal unless `god`). */
function quiet(L, params = {}) {
  const w = new World(L, { params });
  for (const a of w.aliens) { a.alive = false; w.physics.removeHitbox(a); }
  w.reserve = 0;
  w.director.hordeSize = 0;
  return w;
}

describe('the ore barge class', () => {
  it('is a hull class with a seed code, and never comes of a bare seed', () => {
    const C = HULL_CLASSES.barge;
    expect(C.code).toBe('ORB');
    expect(CLASS_KEYS).toContain('barge');
    expect(parseSeed('orb-a1')).toEqual({ cls: 'barge', seed: 'A1' });
    expect(seedCode('barge', 'a1')).toBe('ORB-A1');
    expect(classFor('X', 'barge')).toBe('barge');
    for (let i = 0; i < 500; i++) expect(classFor(`bare${i}`)).not.toBe('barge');
    // Its rooms are its own, and its story.
    for (const k of ['ore_hold', 'drill_bay', 'refinery']) expect(ROOM_TYPES[k].only).toEqual(['barge']);
    expect(C.stories.blowout).toBeGreaterThan(0);
    expect(STORIES.blowout.weight).toBe(0);
    let told = 0;
    for (let i = 0; i < 200; i++) {
      if (storyFor(`S${i}`, 'barge').key === 'blowout') told++;
      for (const k of OTHERS) expect(storyFor(`S${i}`, k).key).not.toBe('blowout');
    }
    expect(told).toBeGreaterThan(30);
  });

  it('generates ships of its own shape, rooms and kit, dressed for the stars', () => {
    const seen = { types: new Set(), props: new Set(), tall: 0, mirrored: 0 };
    for (const s of SEEDS) {
      const L = generateLevel(s);
      expect(L.cls).toBe('barge');
      expect(L.decks).toBeGreaterThanOrEqual(2);
      expect(L.decks).toBeLessThanOrEqual(3);
      expect(L.dockDeck).toBe(0);
      if (L.mirror) seen.mirrored++;
      const counts = {};
      for (const r of L.rooms) {
        if (r.exterior) continue;
        const T = ROOM_TYPES[r.type];
        expect(!T.only || T.only.includes('barge')).toBe(true);
        expect(!!r.dust).toBe(!!T.dust); // (the holds and drill bays hang with dust; nothing else does)
        if (r.tall) seen.tall++;
        counts[r.type] = (counts[r.type] ?? 0) + 1;
        seen.types.add(r.type);
        for (const p of r.props) {
          expect(PROPS[p.kind]).toBeTruthy();
          seen.props.add(p.kind);
          if (p.kind === 'ore_cart') { expect(p.obstacle).toBe('jump'); expect(p.x1 - p.x0).toBeCloseTo(PROPS.ore_cart.w, 5); }
        }
      }
      for (const [k, q] of Object.entries(HULL_CLASSES.barge.quotas)) expect(counts[k] ?? 0).toBeLessThanOrEqual(q);
      const pieces = exteriorPieces(L);
      expect(pieces.length).toBeGreaterThan(10);
      expect(pieces.some((p) => p.glow)).toBe(true);
    }
    for (const k of ['ore_hold', 'drill_bay', 'refinery', 'galley']) expect(seen.types.has(k)).toBe(true);
    for (const k of ['ore_hopper', 'drill', 'conveyor', 'smelter', 'ore_cart', 'charge_crate']) expect(seen.props.has(k)).toBe(true);
    expect(seen.tall).toBeGreaterThan(0);
    expect(seen.mirrored).toBeGreaterThan(0);
  });

  it('is offered by the sector and named like a miner, and the picker unlocks it for two freighters', () => {
    const o = makeOffer(new Rng('offer', 'x'), 'barge', 'AB12', { twists: 1 });
    expect(o.seed).toBe('ORB-AB12');
    expect(o.name).toMatch(/^(MMV|MCV|ISV) /);
    expect(o.modifiers).not.toContain('refugees');
    let barges = 0;
    for (let i = 0; i < 12; i++) {
      for (const n of makeSector(`kestrel${i}`).nodes) {
        if (n.cls === 'barge') { barges++; expect(n.boss).toBe(false); }
      }
    }
    expect(barges).toBeGreaterThan(3);
    expect(GATED_HULLS).toContain('barge');
    const r = newRecord();
    expect(unlockedHulls(r)).not.toContain('barge');
    expect(lockedHulls(r).barge).toBe(UNLOCKS.barge.deed);
    r.hulls.freighter = 1;
    expect(UNLOCKS.barge.when(r)).toBe(false);
    r.hulls.freighter = 2;
    expect(UNLOCKS.barge.when(r)).toBe(true);
  });
});

describe('the barge\'s hazards', () => {
  it('a crate of mining charges is the biggest blast aboard', () => {
    const { L } = shipWith((r) => r.props.some((p) => p.kind === 'charge_crate'));
    const w = quiet(L, { god: true });
    const e = w.props.find((p) => p.prop.kind === 'charge_crate');
    expect(e.explosive).toBe(true);
    const blasts = [];
    w.on('explosion', (ev) => blasts.push(ev));
    w.hazards.destroy(e, null, 0.05);
    for (let i = 0; i < 12; i++) w.step(STEP);
    expect(blasts).toHaveLength(1);
    expect(blasts[0].r).toBe(PROPS.charge_crate.blast.r);
    expect(blasts[0].r).toBeGreaterThan(BLAST.RADIUS);
    expect(PROPS.charge_crate.blast.damage).toBeGreaterThan(BLAST.DAMAGE);
  });

  it('the first blast in a dusty hold lights the air: everyone in it burns, every charge goes, the deck burns end to end - once', () => {
    const { L, room } = shipWith((r) => r.dust && r.x1 - r.x0 >= 16 && r.props.some((p) => PROPS[p.kind].explosive));
    const w = quiet(L);
    const m = w.marines[0];
    Object.assign(m, { x: room.x1 - 1.5, y: room.y0, room: room.id });
    const hp = m.hp;
    const flashes = [];
    w.on('dust-flash', (ev) => flashes.push(ev));
    const fires0 = w.hazards.fires.length;
    // A small blast at the far end of the room: the marine is well outside its radius.
    w.hazards.explode(room.x0 + 1.5, room.y0 + 0.6, null, { r: 1.5, damage: 10, room: room.id });
    expect(flashes).toHaveLength(1);
    expect(flashes[0].room).toBe(room);
    expect(room.dustBurnt).toBe(true);
    expect(m.hp).toBeLessThan(hp);
    expect(hp - m.hp).toBeGreaterThanOrEqual(DUST.DAMAGE * 0.5);
    for (const p of w.props) if (p.prop.room === room.id && p.explosive) expect(p.alive).toBe(false);
    expect(w.hazards.fires.length - fires0).toBeGreaterThanOrEqual(Math.round((room.x1 - room.x0 - 2) / DUST.SPACING));
    expect(w.hazards.fires.filter((f) => f.room === room.id).length).toBeGreaterThan(1);
    // The dust is burnt out: the next blast is just a blast.
    const hp2 = m.hp;
    w.hazards.explode(room.x0 + 1.5, room.y0 + 0.6, null, { r: 1.5, damage: 10, room: room.id });
    expect(flashes).toHaveLength(1);
    expect(m.hp).toBe(hp2);
  });

  it('the squad never shoots a drum in a dusty hold it is standing in', () => {
    const { L, room } = shipWith((r) => r.dust && r.x1 - r.x0 >= 16 && r.props.some((p) => PROPS[p.kind].explosive));
    const w = new World(L, { params: { god: true } });
    const e = w.props.find((p) => p.prop.room === room.id && p.explosive);
    // One hostile beside the drum, the squad 7 m off in the same room: a shot worth taking anywhere else.
    const a = w.aliens[0];
    Object.assign(a, { alive: true, state: 'hunt', x: e.x + 0.8, y: room.y0, room: room.id });
    const side = e.x - room.x0 > room.x1 - e.x ? -1 : 1;
    for (const m of w.squad.order) Object.assign(m, { x: e.x + side * 7, y: room.y0, room: room.id });
    expect(barrelValue(w, e)).toBe(0);
    room.dustBurnt = true;
    expect(barrelValue(w, e)).toBeGreaterThan(0);
  });
});
