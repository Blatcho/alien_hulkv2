// Breakable walls and lights. Bulkheads between rooms (gen/populate.js placeWalls, config WALLS)
// come down under enough blast damage (world.damageWall -> breach) into a doorway the ship never
// had; the lamps along the back walls (placeLamps, sim/hazards.js makeLamps) are shot out one
// by one in lead mode or all at once by a blast, and a room with every lamp gone is dark
// (sim/light.js unlit: sight, hearing, the map).
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LAMPS, WALLS, WORLD } from '../src/core/config.js';
import { CLASS_KEYS, seedCode } from '../src/gen/classes.js';
import { generateLevel } from '../src/gen/level.js';
import { G, initPhysics } from '../src/physics/physics.js';
import { BLAST, lampOnRay } from '../src/sim/hazards.js';
import { darkRoom } from '../src/sim/kit.js';
import { unlit } from '../src/sim/light.js';
import { World } from '../src/sim/world.js';
import { aura, roomAura } from '../src/vis/sight.js';
import { LevelView } from '../src/render/levelView.js';

const STEP = 1 / 60;
beforeAll(async () => { await initPhysics(); });
const run = (w, s) => { for (let i = 0; i < s * 60 && w.status === 'playing'; i++) w.step(STEP); };
function until(w, pred, s) {
  for (let i = 0; i < s * 60 && w.status === 'playing'; i++) { w.step(STEP); if (pred()) return true; }
  return false;
}
/** A ship (a seed, or a level already generated) with nothing hunting on it, stepped once (the physics answers no query before). */
function calm(ship, opts = {}) {
  const w = new World(typeof ship === 'string' ? generateLevel(ship) : ship, { params: { god: true }, ...opts });
  for (const a of w.aliens) { a.alive = false; w.physics.removeHitbox(a); }
  w.reserve = 0;
  w.director.hordeSize = 0;
  w.step(STEP);
  return w;
}
const seeds = [...Array.from({ length: 24 }, (_, i) => `WL${i}`), ...CLASS_KEYS.map((k) => seedCode(k, 'WL'))];
const withWall = (test = () => true) => {
  for (const s of seeds) { const L = generateLevel(s); if (L.walls.length && test(L)) return L; }
  throw new Error('no ship with a bulkhead to bring down');
};
/** Every pair of rooms side by side on a deck, sharing a wall (no hall's void between them), without a door. */
function blindPairs(L) {
  const out = [];
  for (let d = 0; d < L.decks; d++) {
    const rooms = L.rooms.filter((r) => r.deck === d && !r.exterior).sort((p, q) => p.x0 - q.x0);
    for (let i = 0; i + 1 < rooms.length; i++) {
      const [a, b] = [rooms[i], rooms[i + 1]];
      if (Math.abs(a.x1 - b.x0) > 0.01) continue;
      if (L.portals.some((p) => p.kind === 'door' && p.a === a.id && p.b === b.id)) continue;
      out.push([a, b]);
    }
  }
  return out;
}

describe('bulkheads that come down', () => {
  it('every wall between two rooms without a door can come down - a weak seam, or a wall with hit points; the airlock\'s never', () => {
    let walls = 0;
    let mirrored = 0;
    for (const s of seeds) {
      const L = generateLevel(s);
      expect(Array.isArray(L.walls)).toBe(true);
      const ids = new Set([...L.breaches, ...L.walls].map((b) => b.id));
      expect(ids.size).toBe(L.breaches.length + L.walls.length); // one id space: physics, render and world.breach key by it
      for (const [a, b] of blindPairs(L)) {
        const weak = L.breaches.find((q) => q.a === a.id && q.b === b.id);
        const wall = L.walls.find((q) => q.a === a.id && q.b === b.id);
        if (a.type === 'airlock' || b.type === 'airlock') { expect(wall).toBeUndefined(); continue; }
        expect(!!weak !== !!wall).toBe(true); // one or the other, never both
      }
      for (const wl of L.walls) {
        const ra = L.rooms[wl.a];
        const rb = L.rooms[wl.b];
        expect(ra.deck).toBe(rb.deck);
        expect(ra.x1).toBeCloseTo(wl.x, 5); // a on the left, b on the right - mirrored ships too
        expect(rb.x0).toBeCloseTo(wl.x, 5);
        expect(wl.hp).toBe(WALLS.HP);
        expect(wl.open).toBe(false);
        expect(ra.type).not.toBe('airlock');
        expect(rb.type).not.toBe('airlock');
        // One collider, the full height of the deck, tagged for the physics to swap for a lintel.
        const solid = L.solids.filter((q) => q.kind === 'bulkhead' && q.wall === wl.id);
        expect(solid).toHaveLength(1);
        expect(solid[0].y0).toBe(ra.y0);
        expect(solid[0].y1 - solid[0].y0).toBeCloseTo(WORLD.DECK_H - WORLD.SLAB, 5);
        expect(L.solids.some((q) => q.kind === 'breach' && q.breach === wl.id)).toBe(false);
        walls++;
        if (L.mirror) mirrored++;
      }
    }
    expect(walls).toBeGreaterThan(0);
    expect(mirrored).toBeGreaterThan(0);
  });

  it('a blast against it hurts it; enough of them bring it down into a doorway, lintel and all above it intact', () => {
    const L = withWall();
    const w = calm(L);
    const b = L.walls[0];
    const ra = L.rooms[b.a];
    const rb = L.rooms[b.b];
    const hits = [];
    let opened = null;
    w.on('wall-hit', (ev) => hits.push(ev));
    w.on('breach', (ev) => { opened = ev; });
    expect(w.physics.los(b.x - 1, ra.y0 + 1.2, b.x + 1, ra.y0 + 1.2)).toBe(false);
    expect(w.interactables().some((t) => t.kind === 'breach')).toBe(false); // nothing to set a charge on
    w.hazards.explode(b.x - 1.2, ra.y0 + 1, null, { fire: false });
    expect(hits).toHaveLength(1);
    expect(hits[0].wall).toBe(b);
    expect(b.hp).toBeLessThan(WALLS.HP);
    expect(b.hp).toBeGreaterThan(0);
    expect(b.open).toBe(false);
    expect(opened).toBeNull();
    w.step(STEP);
    expect(w.physics.los(b.x - 1, ra.y0 + 1.2, b.x + 1, ra.y0 + 1.2)).toBe(false);
    // Keep at it (the other side as well: the blast's own side is all that matters).
    const before = L.portals.filter((q) => q.kind !== 'hole').length; // (so many blasts on one spot may drop the deck too: tests/floors.test.js)
    for (let i = 0; i < 6 && !b.open; i++) w.hazards.explode(b.x + 1.2, rb.y0 + 1, null, { fire: false });
    expect(b.open).toBe(true);
    expect(b.hp).toBe(0);
    expect(opened.wall).toBe(true);
    expect(opened.breach).toBe(b);
    expect(L.portals.filter((q) => q.kind !== 'hole')).toHaveLength(before + 1);
    const p = L.portals.find((q) => q.breach === b.id);
    expect(p.breach).toBe(b.id);
    expect(p.open).toBe(true);
    expect(ra.portals).toContain(p.id);
    expect(rb.portals).toContain(p.id);
    w.step(STEP);
    expect(w.physics.los(b.x - 1, ra.y0 + 1.2, b.x + 1, ra.y0 + 1.2)).toBe(true); // through the hole
    expect(w.physics.los(b.x - 1, ra.y0 + WORLD.DOOR_H + 0.5, b.x + 1, ra.y0 + WORLD.DOOR_H + 0.5)).toBe(false); // not through the lintel
    const route = w.nav.route({ room: b.a, x: ra.x1 - 1.5 }, { room: b.b, x: rb.x0 + 1.5 });
    expect(route.steps.filter((s) => s.type === 'portal')).toHaveLength(1);
    expect(w.journal.entries.some((e) => /Bulkhead blown through/.test(e.text))).toBe(true);
    // Once.
    expect(w.breach(b.id)).toBe(false);
    expect(w.damageWall(b, 100)).toBe(false);
    for (let i = 0; i < 3; i++) w.hazards.explode(b.x - 1.2, ra.y0 + 1, null, { fire: false });
    expect(hits.filter((h) => h.wall === b).length).toBeLessThanOrEqual(7);
  });

  it('a blast on another deck, or too far off along the deck, does nothing to it', () => {
    const L = withWall();
    const w = calm(L);
    const b = L.walls[0];
    const ra = L.rooms[b.a];
    const otherDeck = ra.deck === 0 ? ra.y0 + WORLD.DECK_H : ra.y0 - WORLD.DECK_H;
    w.hazards.explode(b.x - 1.2, otherDeck + 1, null, { fire: false });
    w.hazards.explode(b.x - BLAST.RADIUS - 1, ra.y0 + 1, null, { fire: false });
    expect(b.hp).toBe(WALLS.HP);
    expect(b.open).toBe(false);
  });

  it('the weak seams go at the first blast, as ever; a wall of the same ship holds', () => {
    const L = withWall((lvl) => lvl.breaches.length > 0);
    const w = calm(L);
    const weak = L.breaches[0];
    const wall = L.walls[0];
    w.hazards.explode(weak.x - 1.2, L.rooms[weak.a].y0 + 1, null, { fire: false });
    expect(weak.open).toBe(true);
    w.hazards.explode(wall.x - 1.2, L.rooms[wall.a].y0 + 1, null, { fire: false });
    expect(wall.open).toBe(false);
  });
});

describe('lamps shot out', () => {
  it('every room has its lamps where the level says, inside its walls - mirrored ships too; a hall has two rows', () => {
    let tall = 0;
    let mirrored = 0;
    for (const s of seeds) {
      const L = generateLevel(s);
      const ids = new Set();
      for (const r of L.rooms) {
        if (r.exterior) { expect(r.lamps ?? []).toHaveLength(0); continue; }
        expect(r.lamps.length).toBeGreaterThan(0);
        for (const l of r.lamps) {
          expect(l.x).toBeGreaterThan(r.x0 + 1);
          expect(l.x).toBeLessThan(r.x1 - 1);
          expect([r.y0, r.y0 + WORLD.DECK_H]).toContain(l.y);
          expect(l.room).toBe(r.id);
          expect(ids.has(l.id)).toBe(false);
          ids.add(l.id);
        }
        if (r.tall) { tall++; expect(r.lamps.some((l) => l.y > r.y0)).toBe(true); }
        if (L.mirror) mirrored++;
      }
    }
    expect(tall).toBeGreaterThan(0);
    expect(mirrored).toBeGreaterThan(0);
  });

  it('they are targets with no collider: the squad\'s rounds never find one, the player\'s own aim does', () => {
    const w = calm('WL0');
    const total = w.level.rooms.reduce((n, r) => n + (r.lamps?.length ?? 0), 0);
    expect(w.lamps).toHaveLength(total);
    expect(w.targets().some((t) => t.kind === 'lamp')).toBe(false); // nothing to pick as a target
    const e = w.lamps.find((l) => w.level.rooms[l.room].dist >= 1);
    expect(w.physics.hitboxes.has(e.id)).toBe(false);
    expect(e.hp).toBe(LAMPS.HP);
    const ox = e.x - 3;
    const oy = e.y - 2;
    const cy = e.y + e.height / 2;
    const d = Math.hypot(e.x - ox, cy - oy);
    // The physics knows nothing of it, whatever the mask; the lamp test finds it.
    const hit = w.physics.raycast(ox, oy, e.x - ox, cy - oy, d + 2, G.WORLD | G.ALIEN | G.CRITTER | G.SURVIVOR | G.PROP);
    expect(hit?.entity?.kind).not.toBe('lamp');
    const lamp = lampOnRay(w, ox, oy, (e.x - ox) / d, (cy - oy) / d, 20);
    expect(lamp?.entity).toBe(e);
    expect(lamp.dist).toBeLessThan(d);
    expect(lamp.dist).toBeGreaterThan(d - 1);
    expect(lampOnRay(w, ox, oy, 1, 0, 20)?.entity).not.toBe(e); // level, under it
    expect(lampOnRay(w, ox, oy, (e.x - ox) / d, (cy - oy) / d, d - 1)).toBeNull(); // out of reach
    e.alive = false;
    expect(lampOnRay(w, ox, oy, (e.x - ox) / d, (cy - oy) / d, 20)?.entity).not.toBe(e); // gone
  });

  it('in lead mode, a round aimed at a lamp takes it out: sparks, a dark fixture, and the room still lit while others burn', () => {
    const w = calm('WL1', { control: 'lead' });
    const m = w.player;
    // (A room whose power no ship event takes: the darkness here is to be the lamps' alone.)
    const powered = (r) => !w.level.events?.some((e) => e.kind === 'power' && e.rooms.includes(r.id));
    const room = w.level.rooms.find((r) => r.lamps?.length >= 2 && !r.exterior && r.dist >= 1 && powered(r));
    expect(room).toBeTruthy();
    const e = w.lamps.find((l) => l.lamp === room.lamps[0]);
    // Stand him four metres from the fixture, facing it, and aim at its middle.
    const dir = e.x > (room.x0 + room.x1) / 2 ? -1 : 1;
    m.x = e.x + dir * 4;
    m.y = room.y0;
    m.room = room.id;
    m.facing = -dir;
    for (const o of w.marines) if (o !== m) { o.x = m.x + dir * 1.5; o.y = room.y0; o.room = room.id; }
    run(w, 0.5);
    const mx = m.x + m.facing * 0.85;
    const my = m.y + 1.5;
    const ax = e.x - mx;
    const ay = e.y + e.height / 2 - my;
    const n = Math.hypot(ax, ay);
    const outs = [];
    w.on('lamp-out', (ev) => outs.push(ev));
    w.steer({ aimX: ax / n, aimY: ay / n, fire: true });
    expect(until(w, () => outs.length > 0, 4)).toBe(true);
    w.steer({ fire: false });
    expect(outs[0].entity).toBe(e);
    expect(outs[0].by).toBe(m);
    expect(outs[0].last).toBe(false);
    expect(outs[0].blast).toBe(false);
    expect(e.alive).toBe(false);
    expect(e.lamp.broken).toBe(true);
    expect(room.lightsOut).toBeUndefined();
    expect(unlit(room)).toBe(false);
  });

  it('with the last lamp in a room gone the room is dark: the aura shrinks, the flare rule fires, the map and the journal say so', () => {
    const w = calm('WL2');
    const room = w.level.rooms.find((r) => r.lamps?.length >= 2 && !r.exterior && r.dist >= 1 && r.light === 'normal');
    expect(room).toBeTruthy();
    const m = w.squad.leader;
    const wide = roomAura(m, room);
    expect(wide).toBe(aura(m));
    const mine = w.lamps.filter((l) => l.room === room.id);
    const outs = [];
    w.on('lamp-out', (ev) => outs.push(ev));
    for (const e of mine.slice(0, -1)) w.damage(e, 20, null, { x: e.x, y: e.y, dx: 1, dy: 0 });
    expect(outs).toHaveLength(mine.length - 1);
    expect(outs.every((o) => !o.last)).toBe(true);
    expect(unlit(room)).toBe(false);
    expect(darkRoom(w, room)).toBe(false);
    const last = mine[mine.length - 1];
    w.damage(last, LAMPS.HP / 2, null, { x: last.x, y: last.y, dx: 1, dy: 0 }); // winged
    expect(last.alive).toBe(true);
    w.damage(last, LAMPS.HP / 2, null, { x: last.x, y: last.y, dx: 1, dy: 0 });
    expect(last.alive).toBe(false);
    expect(outs[outs.length - 1].last).toBe(true);
    expect(room.lightsOut).toBe(true);
    expect(unlit(room)).toBe(true);
    expect(darkRoom(w, room)).toBe(true);
    expect(roomAura(m, room)).toBeLessThan(wide);
    expect(w.journal.entries.some((e) => /Lights out: .* dark/.test(e.text))).toBe(true);
    expect(w.journal.entries.filter((e) => /dark/.test(e.text))).toHaveLength(1); // the last one, not every one
  });

  it('a blast takes the lamps within most of its reach along the deck, and leaves the next one burning', () => {
    const w = calm('WL3');
    const room = w.level.rooms.find((r) => r.lamps?.length >= 3 && !r.exterior);
    expect(room).toBeTruthy();
    const mine = w.lamps.filter((l) => l.room === room.id).sort((a, b) => a.x - b.x);
    const near = mine[0];
    expect(mine[1].x - near.x).toBeGreaterThan(BLAST.RADIUS * LAMPS.BLAST); // (6 m apart, give or take)
    const outs = [];
    w.on('lamp-out', (ev) => outs.push(ev));
    w.hazards.explode(near.x + 1, room.y0 + 0.6, null, { fire: false });
    expect(near.alive).toBe(false);
    expect(outs).toHaveLength(1);
    expect(outs[0].blast).toBe(true);
    expect(mine[1].alive).toBe(true);
    expect(room.lightsOut).toBeUndefined();
    // One on the deck above, right over it, is none of its business.
    const above = w.lamps.find((l) => l.alive && Math.abs(l.x - near.x) < 1 && l.y > near.y);
    if (above) expect(above.alive).toBe(true);
  });

  it('the squad never shoots a lamp: a long fight leaves every lamp that no blast reached', () => {
    // A ship with its aliens on it, autoplay: lamps die to explosions only.
    const w = new World(generateLevel('WL4'), { params: { autoplay: true, god: true } });
    let blasts = 0;
    const outs = [];
    w.on('explosion', () => blasts++);
    w.on('lamp-out', (ev) => outs.push(ev));
    run(w, 60);
    expect(w.stats.shots).toBeGreaterThan(0);
    if (!blasts) expect(outs).toHaveLength(0);
    for (const o of outs) expect(o.blast).toBe(true); // (a barrel they shot, maybe - never a round into the lamp)
  }, 60000);
});

describe('in the scene', () => {
  it('without the kit, the level view still hangs the lights, darkens a shot one and tears a wall open', () => {
    const L = withWall();
    const view = new LevelView(L, null);
    const group = view.build();
    expect(group.children.length).toBeGreaterThan(0);
    const roomLamps = L.rooms.reduce((n, r) => n + (r.lamps?.length ?? 0), 0);
    expect(view.lamps.filter((l) => l.id !== undefined)).toHaveLength(roomLamps);
    const lamp = view.lamps.find((l) => l.id !== undefined);
    view.update(0.1, 1);
    expect(lamp.k).toBeGreaterThan(0.5);
    view.breakLamp(lamp.id);
    expect(lamp.broken).toBe(true);
    for (let i = 0; i < 30; i++) view.update(1 / 30, i / 30);
    expect(lamp.k).toBeLessThan(0.01);
    // A room gone dark takes the rest with it.
    const other = view.lamps.find((l) => l.id !== undefined && !l.broken);
    L.rooms[other.room].lightsOut = true;
    for (let i = 0; i < 60; i++) view.update(1 / 30, i / 30);
    expect(other.k).toBeLessThan(0.05);
    // The wall is an object of its own, swapped for the torn one.
    const wall = L.walls[0];
    const v = view.breachWalls.get(wall.id);
    expect(v).toBeTruthy();
    expect(v.open).toBe(false);
    const was = v.obj;
    expect(group.children).toContain(was);
    view.openBreach(wall.id);
    expect(v.open).toBe(true);
    expect(group.children).not.toContain(was);
    expect(group.children).toContain(v.obj);
    expect(v.obj).toBeInstanceOf(THREE.Object3D);
  });
});
