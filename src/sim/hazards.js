// Destructible scenery. Fuel barrels and gas cylinders explode (area damage to everyone, chain
// reactions, a huge noise that wakes the ship) and leave a fire burning where they stood;
// consoles short out; furniture breaks; a fuse box going kills its room's lights for good.
// A container smashed open spills what it held - the hardy things survive the blast, the
// delicate don't (loot by force). A blast against a weak bulkhead (gen/populate.js
// placeBreaches) opens it; enough blasts bring any bulkhead between rooms down (config WALLS).
// The lamps along the walls are targets too (makeLamps): shot out one by one in lead mode, or
// all at once by a blast - and a room with every lamp gone is dark. An ore barge's holds hang
// with ore dust (gen/templates.js ROOM_TYPES dust): the first blast in one lights the air itself
// (igniteDust) - everyone in the room scorched, every charge in it going up, the deck burning
// end to end - and its crated mining charges (charge_crate) are the biggest blast aboard.
//
// Barrels are only hit by rounds that MISS their target (stray fire) or on purpose: a
// trooper takes the shot when hostiles bunch up next to a barrel and no friendly is close.
import { DUST, LAMPS, WALLS, WORLD } from '../core/config.js';
import { Rng } from '../core/rng.js';
import { roomAt } from '../gen/level.js';
import { G } from '../physics/physics.js';
import { PROPS } from '../gen/templates.js';
import { wake } from './alien.js';
import { rollWeapon } from './loot.js';

export const BLAST = { RADIUS: 4.2, DAMAGE: 115, NOISE: 45, CHAIN_DELAY: 0.14, SAFE_DIST: 4.8, BREACH: 2.4 };
/** The fire a blast leaves on the deck: how long it burns, how far it reaches, what it does per tick. */
export const FIRE = { TIME: 7, R: 1.5, TICK: 0.5, DAMAGE: 4, ALIEN: 7 };
const GRADES = ['common', 'rare', 'epic', 'legendary'];

let nextPropId = 1;

/** Entity wrappers for destructible props, with Rapier hitboxes (group PROP). */
export function makeDestructibles(world) {
  const list = [];
  for (const room of world.level.rooms) {
    for (const prop of room.props) {
      const def = PROPS[prop.kind];
      if (!def.hp) continue;
      const e = {
        id: `prop${nextPropId++}`, kind: 'prop', prop, explosive: !!def.explosive,
        x: prop.x, y: room.y0, z: prop.z, room: room.id, height: def.h ?? 1.1,
        hp: def.hp, maxHp: def.hp, alive: true, visible: false, moving: false, state: 'still', lastHitBy: null,
      };
      world.physics.addHitbox(e, def.w * 0.8, e.height, G.PROP);
      world.physics.moveHitbox(e);
      list.push(e);
    }
  }
  return list;
}

let nextLampId = 1;

/**
 * Entity wrappers for the lamps along the back walls (gen/populate.js placeLamps). They have no
 * collider: only the player's own aim finds them (lead mode - lampOnRay, after the physics has
 * had its say), and blasts (explode); the squad's rounds pass them by, strays after a miss too.
 */
export function makeLamps(world) {
  const list = [];
  for (const room of world.level.rooms) {
    for (const lamp of room.lamps ?? []) {
      list.push({
        id: `lamp${nextLampId++}`, kind: 'lamp', lamp, explosive: false,
        x: lamp.x, y: lamp.y + LAMPS.Y, z: WORLD.BACK_Z + 0.6, room: room.id, height: LAMPS.H, width: LAMPS.W,
        hp: LAMPS.HP, maxHp: LAMPS.HP, alive: true, visible: false, moving: false, state: 'still', lastHitBy: null,
      });
    }
  }
  return list;
}

/**
 * The first lamp a ray from (x, y) along (dx, dy) meets within `maxDist`, as {entity, dist, x, y},
 * or null: a slab test against each fixture's box (bottom-centre anchored, like a hitbox).
 */
export function lampOnRay(world, x, y, dx, dy, maxDist) {
  let best = null;
  for (const e of world.lamps ?? []) {
    if (!e.alive) continue;
    const hw = e.width / 2;
    let t0 = 0;
    let t1 = maxDist;
    for (const [p, d, lo, hi] of [[x, dx, e.x - hw, e.x + hw], [y, dy, e.y, e.y + e.height]]) {
      if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) { t0 = Infinity; break; } continue; }
      const a = (lo - p) / d;
      const b = (hi - p) / d;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
    if (t0 > t1 || t0 <= 0 || t0 >= maxDist) continue;
    if (!best || t0 < best.dist) best = { entity: e, dist: t0, x: x + dx * t0, y: y + dy * t0 };
  }
  return best;
}

/** Nobody friendly inside the blast radius of this barrel. */
export function blastSafe(world, barrel) {
  const cx = barrel.x;
  const cy = barrel.y + 0.6;
  for (const m of world.squad.order) if (Math.hypot(m.x - cx, m.y - cy) < BLAST.SAFE_DIST) return false;
  for (const s of world.survivors ?? []) if (s.alive && s.identified && Math.hypot(s.x - cx, s.y - cy) < BLAST.SAFE_DIST) return false;
  return true;
}

/** A room whose ore dust a blast would light (gen/templates.js ROOM_TYPES dust), with a friendly in it. */
export function dustRisk(world, roomId) {
  const room = world.level.rooms[roomId];
  if (!room?.dust || room.dustBurnt) return false;
  return world.squad.order.some((m) => m.room === roomId) || (world.survivors ?? []).some((s) => s.alive && s.identified && s.room === roomId);
}

/**
 * Is blowing this barrel up worth it right now? Returns hostiles in blast range (0 = no). Never
 * in a dusty hold the squad is standing in: the whole room would go with it.
 */
export function barrelValue(world, barrel) {
  if (!barrel.explosive || !barrel.alive || !blastSafe(world, barrel) || dustRisk(world, barrel.prop.room)) return 0;
  const cx = barrel.x;
  const cy = barrel.y + 0.6;
  const R = (PROPS[barrel.prop.kind].blast?.r ?? BLAST.RADIUS) * 0.75;
  let n = 0;
  for (const a of world.aliens) {
    if (a.alive && a.state !== 'vent' && a.state !== 'dormant' && Math.hypot(a.x - cx, a.y - cy) < R) n++;
  }
  return n;
}

export class Hazards {
  constructor(world) {
    this.world = world;
    this.pending = []; // scheduled explosions {t, e}
    this.fires = [];   // burning deck {id, x, y, room, until, next}
    this.rng = new Rng(world.level.seed, 'spill');
    this.nextFire = 1;
  }

  /** A destructible reached 0 hp. */
  destroy(e, source = null, delay = 0.04) {
    const w = this.world;
    if (!e.alive) return;
    e.alive = false;
    e.prop.destroyed = true;
    w.physics.removeHitbox(e);
    this.spill(e.prop, source ?? e.lastHitBy);
    if (PROPS[e.prop.kind].fuse) this.blowFuse(e);
    w.emit('prop-destroyed', { entity: e, prop: e.prop });
    if (e.explosive) this.pending.push({ t: w.time + delay, e });
  }

  /**
   * Loot by force: a container smashed open. Credits, ammo, keycards and kit survive; stims,
   * medkits and rations don't; a weapon may come out a grade worse; a sealed locker needs no
   * hacking any more; whatever was hiding inside comes out, hurt.
   */
  spill(prop, by) {
    const w = this.world;
    if (prop.encounter === 'armoury' || prop.encounter === 'locker') { prop.encounter = null; prop.encounterDone = true; }
    w.squad?.featureCache?.delete(prop.room); // (an encounter became plain loot)
    if (!prop.loot || prop.searched) return;
    const L = prop.loot;
    if (L.type === 'ambush') {
      prop.searched = true;
      prop.loot = { type: 'empty' };
      if (w.reserve <= 0) return;
      w.reserve--;
      const room = w.level.rooms[prop.room];
      const a = w.addAlien(w.breed(prop.x, room.y0, prop.room, 'hunt'));
      a.hp = Math.max(1, Math.round(a.hp * 0.4));
      a.wakeT = 0.3;
      w.emit('ambush', { count: 1, prop, blasted: true });
      return;
    }
    if (L.type === 'stim' || L.type === 'medkit' || L.type === 'food' || L.type === 'drink') prop.loot = { type: 'ruined' };
    else if (L.type === 'treasure' && this.rng.chance(0.5)) prop.loot = { type: 'ruined' };
    else if (L.type === 'weapon' && L.item.rarity !== 'common' && this.rng.chance(0.5)) {
      L.item = rollWeapon(this.rng, { cls: L.item.cls, rarity: GRADES[GRADES.indexOf(L.item.rarity) - 1] });
      L.bent = true;
    }
    w.emit('spilled', { prop, by });
  }

  /** A fuse box blown: that room's lights go, and stay gone (nothing to reset). */
  blowFuse(e) {
    const w = this.world;
    const room = w.level.rooms[e.room];
    room.powerOut = true;
    room.fuseBlown = true;
    w.emit('fuse-blown', { room, prop: e.prop, x: e.x, y: e.y });
  }

  /**
   * A lamp shot out (or blown): glass and sparks, the fixture dark for good - and with the last
   * one in the room gone, the room is dark (sim/light.js unlit: sight, hearing, the map).
   */
  breakLamp(e, source = null, blast = false) {
    const w = this.world;
    if (!e.alive) return;
    e.alive = false;
    e.hp = 0;
    e.lamp.broken = true;
    const room = w.level.rooms[e.room];
    const last = (room.lamps ?? []).every((l) => l.broken);
    if (last) room.lightsOut = true;
    // (No noise of its own: the round or the blast that took it made all the noise there is.)
    w.emit('lamp-out', { entity: e, lamp: e.lamp, room, x: e.x, y: e.y, by: source ?? e.lastHitBy, last, blast });
  }

  update() {
    const w = this.world;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i].t > w.time) continue;
      const { e } = this.pending.splice(i, 1)[0];
      this.explode(e.x, e.y + 0.6, e.lastHitBy, { ...(PROPS[e.prop.kind].blast ?? {}), room: e.room });
    }
    // The fires: they burn whoever stands in them, then go out.
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      if (w.time >= f.until) { this.fires.splice(i, 1); w.emit('blast-fire-out', { id: f.id }); continue; }
      if (w.time < f.next) continue;
      f.next = w.time + FIRE.TICK;
      for (const v of [...w.marines, ...w.aliens, ...w.critters, ...(w.survivors ?? [])]) {
        if (!v.alive || v.state === 'rescued' || v.room !== f.room || Math.abs(v.x - f.x) > FIRE.R || v.y > f.y + 1.2 || v.y < f.y - 0.5) continue;
        if (v.kind === 'alien' && (v.state === 'vent' || v.surface !== 'floor')) continue;
        if (v.kind === 'marine' || v.kind === 'survivor') w.burn(v, FIRE.DAMAGE);
        else w.damage(v, FIRE.ALIEN, null, { x: v.x, y: v.y + 0.6, dx: 0, dy: 0.4, fire: true });
      }
    }
  }

  /** Is that spot on the deck burning? */
  burning(room, x) { return this.fires.some((f) => f.room === room && Math.abs(f.x - x) <= FIRE.R); }

  /**
   * A blast: a fuel barrel by default; a gas cylinder (templates.js PROPS blast) or a frag
   * grenade passes its own radius, damage and noise. It leaves a fire, and opens a weak
   * bulkhead it goes off against.
   */
  explode(x, y, source, { r = BLAST.RADIUS, damage = BLAST.DAMAGE, noise = BLAST.NOISE, grenade = false, room = null, fire = true } = {}) {
    const w = this.world;
    const R = r;
    w.emit('explosion', { x, y, r: R, grenade });
    w.noise(x, y, noise);
    const victims = [...w.marines, ...w.aliens, ...w.critters, ...(w.survivors ?? []), ...w.props];
    for (const v of victims) {
      if (!v.alive) continue;
      const vy = v.y + (v.height ?? 1) * 0.5;
      const d = Math.hypot(v.x - x, vy - y);
      if (d > R || !w.physics.los(x, y, v.x, vy)) continue;
      const k = Math.pow(1 - d / R, 1.2);
      const dir = Math.sign(v.x - x) || 1;
      if (v.kind === 'prop') {
        // Chain reaction: neighbouring barrels go up a beat later.
        v.hp -= damage * k;
        v.lastHitBy = source;
        if (v.hp <= 0) this.destroy(v, source, BLAST.CHAIN_DELAY);
        continue;
      }
      if (v.kind === 'marine' && w.params.god) continue;
      if (v.kind === 'alien') {
        if (v.state === 'dormant') wake(w, v, 'explosion');
        v.staggerT = 0.9;
        if (!v.trav && v.state !== 'vent') v.x += dir * 1.2 * k;
      }
      w.damage(v, damage * k, source, { x: v.x, y: vy, dx: dir, dy: 0.3, explosion: true, stagger: 0.9 }); // (knocks crawlers off the ceiling)
    }
    // The lights go with the blast: the pressure up the wall takes every lamp on the deck within
    // most of its reach (config LAMPS.BLAST) that it can see.
    for (const v of w.lamps ?? []) {
      if (!v.alive || Math.abs(v.x - x) > R * LAMPS.BLAST) continue;
      if (y < v.y - LAMPS.Y - 0.5 || y > v.y + 1) continue; // its deck only
      if (!w.physics.los(x, y, v.x, v.y + v.height / 2)) continue;
      v.lastHitBy = source;
      this.breakLamp(v, source, true);
    }
    // A shut door in the blast: off its rails given enough (config DOORS) - through the doorway's
    // own side only (a wall between keeps it).
    for (const p of w.level.portals) {
      if (p.kind !== 'door' || p.open || p.destroyed || p.outer || p.airlock) continue;
      const ra = w.level.rooms[p.a];
      if (y < ra.y0 - 0.5 || y > ra.y0 + WORLD.DOOR_H + 0.5) continue;
      const d = Math.hypot(p.x - x, Math.max(0, Math.abs(y - (ra.y0 + 1.2)) - 1.2));
      if (d > R) continue;
      const side = Math.sign(x - p.x) || 1;
      if (!w.physics.los(x, y, p.x + side * (WORLD.DOOR_W / 2 + 0.3), Math.min(y, ra.y0 + 2.5))) continue;
      w.damageDoor(p, damage * Math.pow(1 - d / R, 1.2), source, { x: p.x, y: Math.min(y, ra.y0 + 2.5), dx: -side });
    }
    const rid = room ?? roomAt(w.level, x, y);
    if (fire && rid >= 0) this.light(x, w.level.rooms[rid].y0, rid, R / BLAST.RADIUS);
    if (rid >= 0) this.igniteDust(rid, x, source);
    for (const b of w.level.breaches ?? []) {
      if (b.open) continue;
      const ra = w.level.rooms[b.a];
      if (Math.abs(b.x - x) <= BLAST.BREACH * (R / BLAST.RADIUS) && y > ra.y0 - 0.5 && y < ra.y1 + 0.5) w.breach(b.id, source);
    }
    // Any other bulkhead in the blast takes it (config WALLS): enough blasts bring it down. Through
    // the blast's own side of it only, from the deck it stands on.
    for (const b of w.level.walls ?? []) {
      if (b.open) continue;
      const ra = w.level.rooms[b.a];
      if (y < ra.y0 - 0.5 || y > ra.y0 + WORLD.DOOR_H + 0.5) continue;
      const d = Math.hypot(b.x - x, Math.max(0, Math.abs(y - (ra.y0 + 1.5)) - 1.5));
      if (d > R) continue;
      const side = Math.sign(x - b.x) || 1;
      if (!w.physics.los(x, y, b.x + side * (WORLD.WALL / 2 + 0.3), Math.min(y, ra.y0 + 2.5))) continue;
      w.damageWall(b, damage * Math.pow(1 - d / R, 1.2), source, { x: b.x, y: Math.min(y, ra.y0 + 2.5), dx: -side });
    }
    // The deck plating under it (config FLOORS; gen/populate.js placeFloors): every panel within
    // reach on the deck the blast is on takes it, by how far off it is; enough and one gives way
    // (world.holeFloor). A wall between keeps a panel in the next room out of it.
    for (const f of w.level.floors ?? []) {
      if (f.open || y < f.y - 0.3 || y > f.y + 2.2) continue;
      const d = Math.hypot(Math.max(0, f.x0 - x, x - f.x1), Math.max(0, y - f.y));
      if (d > R) continue;
      const px = Math.min(f.x1, Math.max(f.x0, x));
      if (!w.physics.los(x, y, px, f.y + 0.3)) continue;
      w.damageFloor(f, damage * Math.pow(1 - d / R, 1.2), source, { x: px, y: f.y });
    }
  }

  /**
   * Ore dust lit (config DUST): the first blast in a dusty room burns the air out of it. Everyone
   * in the room is scorched and staggered (sleepers wake), every charge and drum in it goes up in
   * turn, nearest the blast first, and the deck burns end to end. Once per room.
   */
  igniteDust(rid, x, source = null) {
    const w = this.world;
    const room = w.level.rooms[rid];
    if (!room?.dust || room.dustBurnt) return;
    room.dustBurnt = true;
    const mid = (room.x0 + room.x1) / 2;
    w.emit('dust-flash', { room, x0: room.x0, x1: room.x1, x, y: room.y0, source });
    w.noise(mid, room.y0 + 1, DUST.NOISE);
    const here = (v) => v.alive && (v.room ?? roomAt(w.level, v.x, v.y + 0.5)) === rid;
    for (const v of [...w.marines, ...w.aliens, ...w.critters, ...(w.survivors ?? [])]) {
      if (!here(v)) continue;
      if (v.kind === 'marine' && w.params.god) continue;
      const dir = Math.sign(v.x - x) || 1;
      if (v.kind === 'alien') {
        if (v.state === 'dormant') wake(w, v, 'explosion');
        v.staggerT = 0.6;
      }
      w.damage(v, v.kind === 'alien' ? DUST.ALIEN : DUST.DAMAGE, source, { x: v.x, y: v.y + (v.height ?? 1) * 0.5, dx: dir, dy: 0.3, explosion: true, stagger: 0.6 });
    }
    for (const p of w.props) {
      if (!p.alive || !p.explosive || p.prop.room !== rid) continue;
      p.lastHitBy = source;
      this.destroy(p, source, BLAST.CHAIN_DELAY + Math.abs(p.x - x) * DUST.DELAY);
    }
    const [l, r] = [room.x0 + 1, room.x1 - 1];
    const n = Math.max(1, Math.round((r - l) / DUST.SPACING));
    for (let i = 0; i < n; i++) this.light(l + ((i + 0.5) * (r - l)) / n, room.y0, rid, 0.8);
    const voice = w.marines.find((m) => m.alive && m.room === rid) ?? w.marines.find((m) => m.alive);
    if (voice) w.barks?.say(voice, 'dust', 0.9);
  }

  /** A fire where a blast was: FIRE.TIME seconds of burning deck (less for a small blast). */
  light(x, y, room, scale = 1) {
    const w = this.world;
    const f = { id: `f${this.nextFire++}`, x, y, room, until: w.time + FIRE.TIME * Math.min(1, Math.max(0.5, scale)), next: w.time + FIRE.TICK };
    this.fires.push(f);
    w.emit('blast-fire', { id: f.id, x, y, room, until: f.until });
  }
}
