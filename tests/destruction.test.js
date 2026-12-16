// Destructible doors (world.damageDoor / destroyDoor, config DOORS): blasts in the doorway,
// rounds into a shut door, the big breeds smashing one - and what a door off its rails means
// for the squad, the controls and everything aboard. Plus the effects system's new pieces.
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DOORS, WEAPONS, WORLD } from '../src/core/config.js';
import { generateLevel } from '../src/gen/level.js';
import { initPhysics } from '../src/physics/physics.js';
import { makeAlien } from '../src/sim/entities.js';
import { World } from '../src/sim/world.js';
import { Fx } from '../src/render/fx.js';

const STEP = 1 / 60;
beforeAll(async () => { await initPhysics(); });
const run = (w, s) => { for (let i = 0; i < s * 60 && w.status === 'playing'; i++) w.step(STEP); };
function until(w, pred, s) {
  for (let i = 0; i < s * 60 && w.status === 'playing'; i++) { w.step(STEP); if (pred()) return true; }
  return false;
}
/** A ship with nothing hunting on it, stepped once (the physics answers no query before its first step). */
function calm(seed = 'A1', opts = {}) {
  const w = new World(generateLevel(seed), { params: { god: true }, ...opts });
  for (const a of w.aliens) { a.alive = false; w.physics.removeHitbox(a); }
  w.reserve = 0;
  w.director.hordeSize = 0;
  w.step(STEP);
  return w;
}
/** A shut inner door with floor either side of it, and the deck it stands on. */
function shutDoor(w) {
  const L = w.level;
  const p = L.portals.find((q) => q.kind === 'door' && !q.open && !q.outer && !q.airlock && !q.locked && !q.welded && L.rooms[q.a].y0 === L.rooms[q.b].y0);
  expect(p).toBeTruthy();
  return { p, y: L.rooms[p.a].y0 };
}
/** Is the doorway clear to a ray (a shut door stops it)? A step first: queries see a door's state after it. */
const through = (w, p, y) => { w.step(STEP); return !w.physics.raycast(p.x - 1.5, y + 1.2, 1, 0, 3); };

describe('a door off its rails', () => {
  it('a ray that stops at a shut door says which door; an open one lets it through', () => {
    const w = calm();
    const { p, y } = shutDoor(w);
    const hit = w.physics.raycast(p.x - 1.5, y + 1.2, 1, 0, 3);
    expect(hit).toBeTruthy();
    expect(hit.door).toBe(p.id);
    expect(hit.entity).toBeNull();
    w.setDoor(p, true);
    expect(through(w, p, y)).toBe(true);
  });

  it('a blast in the doorway hurts it; enough of them take it off, open for good', () => {
    const w = calm();
    const { p, y } = shutDoor(w);
    const events = [];
    w.on('door-hit', (e) => events.push(['hit', e.portal.id, Math.round(e.dmg)]));
    w.on('door-destroyed', (e) => events.push(['gone', e.portal.id]));
    w.hazards.explode(p.x - 1.5, y + 0.8, null, { damage: 200, r: 4, fire: false });
    expect(p.hp).toBeLessThan(DOORS.HP);
    expect(p.hp).toBeGreaterThan(0);
    expect(p.open).toBe(false);
    expect(p.destroyed).toBeUndefined();
    expect(events[0][0]).toBe('hit');
    w.hazards.explode(p.x + 1.2, y + 0.8, null, { damage: 300, r: 4, fire: false });
    expect(p.destroyed).toBe(true);
    expect(p.open).toBe(true);
    expect(p.hp).toBe(0);
    expect(events.at(-1)).toEqual(['gone', p.id]);
    expect(through(w, p, y)).toBe(true);
    expect(w.journal.entries.some((e) => /off its rails/.test(e.text))).toBe(true);
    // Nothing to shut: the controls are scrap, the marker is gone, and it can't be closed again.
    w.setDoor(p, false);
    expect(p.open).toBe(true);
    expect(w.interactables().some((t) => t.kind === 'doorctl' && t.portal === p.id)).toBe(false);
    w.encounters.offer('doorctl', { x: p.x, room: p.a, door: p, id: `door${p.id}` }, { key: `doorctl${p.id}` });
    expect(w.squad.decision.options.map((o) => o.id)).toEqual(['leave']);
  });

  it('a blast on the deck below, or an open door, is nothing to it', () => {
    const w = calm();
    const { p, y } = shutDoor(w);
    w.hazards.explode(p.x - 1, y - WORLD.DECK_H + 0.8, null, { damage: 500, r: 4, fire: false });
    expect(p.hp).toBeUndefined();
    expect(p.open).toBe(false);
    w.setDoor(p, true);
    w.hazards.explode(p.x - 1, y + 0.8, null, { damage: 500, r: 4, fire: false });
    expect(p.hp).toBeUndefined();
    expect(p.destroyed).toBeUndefined();
  });

  it('a locked door is heavier, a welded one heavier still; the airlock\'s doors never go', () => {
    const w = calm();
    const { p } = shutDoor(w);
    expect(w.doorHp(p)).toBe(DOORS.HP);
    p.locked = true;
    expect(w.doorHp(p)).toBe(DOORS.LOCKED);
    p.welded = true;
    expect(w.doorHp(p)).toBe(DOORS.WELDED);
    expect(w.damageDoor(p, DOORS.WELDED + 1, null)).toBe(true);
    expect(p.welded).toBe(false);
    expect(p.locked).toBe(false);
    const outer = w.level.portals.find((q) => q.outer);
    const inner = w.level.portals.find((q) => q.airlock);
    for (const d of [outer, inner]) {
      expect(d).toBeTruthy();
      expect(w.damageDoor(d, 10000, null)).toBe(false);
      expect(w.destroyDoor(d)).toBe(false);
      expect(d.destroyed).toBeUndefined();
    }
  });

  it('a brute smashes a door it would have forced; a drone just forces it open', () => {
    for (const [type, smashed] of [['brute', true], ['drone', false]]) {
      const w = calm();
      const { p, y } = shutDoor(w);
      const a = w.addAlien(makeAlien(w.rng, p.x - 1.2, y, p.a, 'hunt', { type }));
      a.trav = { kind: 'force', t: 0, portal: p };
      expect((a.force ?? 1) >= DOORS.SMASH).toBe(smashed);
      expect(until(w, () => p.open, 10)).toBe(true);
      expect(!!p.destroyed).toBe(smashed);
      if (smashed) expect(w.journal.entries.some((e) => /smashed off its rails/.test(e.text))).toBe(true);
    }
  });

  it('rounds into a shut door chip at it, at a fraction of the weapon\'s damage, without a roll', () => {
    const w = calm('A1', { control: 'lead' });
    const { p, y } = shutDoor(w);
    const m = w.player;
    // Stand him in the doorway's room, three metres from the door, facing it.
    const dir = Math.sign(p.x - (w.level.rooms[p.a].x0 + w.level.rooms[p.a].x1) / 2) || 1;
    m.x = p.x - dir * 3;
    m.y = y;
    m.room = p.a;
    m.facing = dir;
    for (const o of w.marines) if (o !== m) { o.x = m.x - dir * 1.5; o.y = y; o.room = p.a; }
    run(w, 0.5);
    const hp0 = p.hp ?? DOORS.HP;
    w.steer({ aimX: dir, aimY: 0, fire: true });
    expect(until(w, () => (p.hp ?? DOORS.HP) < hp0, 4)).toBe(true);
    w.steer({ fire: false });
    const W = WEAPONS[m.weaponKey];
    const perHit = (W.damage[0] + W.damage[1]) / 2 * m.mods.damage * DOORS.GUN;
    const chipped = hp0 - p.hp;
    expect(chipped / perHit).toBeCloseTo(Math.round(chipped / perHit), 5); // whole hits of the mean
    expect(p.destroyed).toBeUndefined();
  });
});

describe('the effects', () => {
  it('a blast, a door burst, a wall hit, a breaking prop, steam and sparks all run on a scene with no renderer', () => {
    const w = calm();
    const fx = new Fx(new THREE.Scene(), w.physics);
    const { p, y } = shutDoor(w);
    fx.setSteam([{ x: p.x - 4, y: y + 2, dir: 1 }]);
    fx.addSparker('c1', p.x - 2, y + 1);
    fx.explosion(p.x - 1, y + 0.8, 4.2);
    fx.doorBurst(p.x, y + 1.2, 1);
    fx.wallHit(p.x - 1, y + 1.4, 1, 6, true);
    fx.propBreak(p.x - 3, y, 1.2, 1);
    expect(fx.holes.count).toBeGreaterThan(0);
    expect(w.physics.debris.some((d) => d.kind === 'chunk')).toBe(true);
    for (let i = 0; i < 90; i++) { w.physics.world.step(); fx.update(1 / 60, { x: p.x, y }); }
    expect(fx.smoke.mesh.count).toBeGreaterThan(0);
    expect(fx.dust.mesh.count).toBeGreaterThan(0);   // (the ambient motes)
    expect(fx.chunkMesh.count).toBeGreaterThan(0);
    for (let i = 0; i < 600; i++) fx.update(1 / 60, null);
    expect(fx.bigFlashes.every((f) => !f.mesh.visible)).toBe(true);
  });

  it('the wrecked door is in the room kit, in the door panel\'s frame', async () => {
    const { readFileSync } = await import('node:fs');
    const m = JSON.parse(readFileSync('public/assets/models/roomkit.meta.json', 'utf8'));
    expect(m.nodes).toContain('door_wreck');
    expect(m.nodes).toContain('door_panel');
    const w = m.pieces.door_wreck;
    expect(w.h).toBeGreaterThan(3.0);  // hangs from the lintel at z = 3 (WORLD.DOOR_H)
    expect(w.w).toBeGreaterThan(WORLD.DOOR_W); // buckled out of the frame
  });
});
