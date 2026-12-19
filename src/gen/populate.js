// Fills a layout with content: room types, props & loot, obstacles, vents and actors.
// Difficulty scales with a room's BFS distance from the airlock (0 near spawn -> 1 at the bow).
import { ALIEN_TYPES, BROOD, CRAWL, DEFEND, FLOORS, HORDE, HOSTILES, POD, SHIP, WALLS, WORLD } from '../core/config.js';
import { LOOT, PROPS, ROOM_TYPES } from './templates.js';
import { HULL_CLASSES, sectionOf, zoneWeight } from './classes.js';
import { bfs, walkLimits } from './layout.js';
import { ceilingSpans, doorInWall, portalEnds, shaftOpening, wallFace } from './level.js';
import { CREW, pickAlienType } from '../sim/entities.js';
import { CONTRACTS } from './contracts.js';
import { rollRelic } from '../meta/relics.js';
import { rollTreasure, rollWeapon } from '../sim/loot.js';
import { NavGraph } from '../nav/graph.js';

function cells(room) { return room.c1 - room.c0 + 1; }

// At most this many of a type per ship unless the hull class says otherwise (gen/classes.js quotas).
const DEFAULT_QUOTAS = { medbay: 2, armory: 2 };

/**
 * What each room is: its hull class's rooms, weighted by where in the ship it sits (zones:
 * engineering aft, cargo low, crew high...), capped by quotas (one medbay, one reactor), and
 * with dead ends favouring armouries and storerooms.
 */
function assignTypes(level, rng) {
  const { rooms, portals, airlock, cockpit, cls } = level;
  const C = HULL_CLASSES[cls] ?? {};
  const quota = { ...DEFAULT_QUOTAS, ...(C.quotas ?? {}) };
  const counts = {};
  const degree = (r) => r.portals.length;
  // Reactor: a big room on the main path, away from both ends - aft, for preference.
  const mids = level.mainPath.slice(3, -3).filter((id) => cells(rooms[id]) >= 3);
  const reactorPick = mids.length ? rng.weighted(mids.map((id) => [id, zoneWeight(cls, sectionOf(level, rooms[id]), 'reactor') * (rooms[id].tall ? 3 : 1)])) : undefined;
  const HALL_TYPES = { cargo: 4, engineering: 3, hydroponics: 3, promenade: 4, magazine: 3, ore_hold: 4, refinery: 2, drill_bay: 1, corridor: 0.5 };
  const story = level.story ?? {};
  const pool = Object.entries(ROOM_TYPES).filter(([, t]) => t.weight > 0 && (!t.only || t.only.includes(cls)));
  for (const room of rooms) {
    room.seed = rng.int(0, 2 ** 30);
    if (room.id === airlock) room.type = 'airlock';
    else if (room.id === cockpit) room.type = 'cockpit';
    else if (room.id === reactorPick) room.type = 'reactor';
    else {
      const deadEnd = degree(room) === 1;
      const sec = sectionOf(level, room);
      const options = pool
        .filter(([k, t]) => (!t.minCells || cells(room) >= t.minCells) && (quota[k] === undefined || (counts[k] ?? 0) < quota[k]))
        .map(([k, t]) => [k, t.weight * (C.types?.[k] ?? 1) * zoneWeight(cls, sec, k) * (deadEnd && (k === 'armory' || k === 'storage') ? 3 : 1) * (room.tall ? HALL_TYPES[k] ?? 0.15 : 1)]);
      room.type = options.length ? rng.weighted(options) : 'corridor';
    }
    counts[room.type] = (counts[room.type] ?? 0) + 1;
    room.light = ROOM_TYPES[room.type].light;
    if (ROOM_TYPES[room.type].dust) room.dust = true; // (ore dust in the air: sim/hazards.js igniteDust)
    room.onMainPath = level.mainPath.includes(room.id);
    room.nest = room.type !== 'airlock' && room.type !== 'cockpit' && degree(room) === 1 && room.dist >= 3 && rng.chance(Math.min(0.95, 0.55 * (level.mods?.nests ?? 1) * (story.nests ?? 1)));
    if (level.mods?.blackout && room.type !== 'airlock') room.light = rng.chance(0.7) ? 'dim' : 'flicker';
    room.explored = false;
    room.seen = false;
  }
  for (const p of portals) if (p.kind === 'door' && (p.a === airlock)) p.airlock = true;
}

/** Floor intervals that must stay clear (door approaches, ladder/stair footprints). */
export function clearZones(level, room) {
  const zones = [];
  const c = SHIP.PORTAL_CLEAR;
  const [wl, wr] = walkLimits(room);
  zones.push([room.x0, wl + 0.4], [wr - 0.4, room.x1]);
  for (const pid of room.portals) {
    const p = level.portals[pid];
    if (p.kind === 'door') {
      if (Math.abs(p.x - room.x0) < 0.01) zones.push([room.x0, room.x0 + c + 0.6]);
      else zones.push([room.x1 - c - 0.6, room.x1]);
    } else if (p.kind === 'ladder') zones.push([p.x - 1.3, p.x + 1.3]);
    else zones.push([Math.min(p.xb, p.xt) - 1.2, Math.max(p.xb, p.xt) + 1.2]);
  }
  return zones;
}

const overlaps = (zones, a, b) => zones.some(([u, v]) => a < v && b > u);

function rollLoot(rng, kind, threat = 0, mods = {}) {
  const boost = { weapon: mods.weapons ?? 1, treasure: mods.treasure ?? 1 };
  const table = (LOOT[kind] ?? LOOT.default).map(([k, w]) => [k, w * (boost[k] ?? 1)]);
  const outcome = rng.weighted(table);
  const luck = (kind === 'weapon_case' ? 0.9 : kind === 'ammo_rack' ? 0.5 : 0.15) + threat * 0.15 + (mods.luck ?? 0);
  switch (outcome) {
    case 'weapon': return { type: 'weapon', item: rollWeapon(rng, { luck }) };
    case 'treasure': return { type: 'treasure', item: rollTreasure(rng, threat) };
    case 'credits': return { type: 'credits', amount: rng.int(2, 12) * 5 };
    case 'ammo': return { type: 'ammo', amount: rng.int(3, 8) * 10 };
    case 'medkit': return { type: 'medkit', amount: 35 };
    case 'stim': return { type: 'stim', amount: 1 };
    case 'ambush': return { type: 'ambush' };
    default: return { type: 'empty' };
  }
}

function placeProps(level, rng) {
  let nextId = 0;
  for (const room of level.rooms) {
    room.props = [];
    const tpl = { ...ROOM_TYPES[room.type] };
    const m = level.mods ?? {};
    tpl.props = tpl.props.map(([k, w]) => [k, w * (k === 'barrel_explosive' ? m.barrels ?? 1 : k === 'safe' ? m.treasure ?? 1 : k === 'weapon_case' ? m.weapons ?? 1 : 1)]);
    const zones = clearZones(level, room);
    const [wl, wr] = walkLimits(room);

    if (room.type === 'airlock') {
      room.props.push({ id: nextId++, kind: 'airlock_hatch', x: wl + 0.6, z: PROPS.airlock_hatch.z, room: room.id });
      continue;
    }
    if (room.type === 'cockpit') {
      const x = wr - 1.8;
      room.props.push({ id: nextId++, kind: 'control_panel', x, z: PROPS.control_panel.z, room: room.id, objective: true });
      room.props.push({ id: nextId++, kind: 'pilot_seat', x: x - 2.2, z: PROPS.pilot_seat.z, room: room.id });
      level.objective = { room: room.id, x: x - 0.4 };
      continue;
    }

    const len = wr - wl;
    const target = Math.round((len / 10) * tpl.density * rng.float(0.7, 1.3));
    const placed = [];
    let obstacles = 0;
    let loot = 0;
    const maxLoot = rng.weighted([[0, 3], [1, 5], [2, 2]]);
    for (let tries = 0; placed.length < target && tries < target * 12; tries++) {
      const kind = rng.weighted(tpl.props);
      const def = PROPS[kind];
      if (def.obstacle && (obstacles >= 1 || room.dist < 2 || cells(room) < 3)) continue;
      if (def.interact && loot >= maxLoot) continue;
      const x = rng.float(wl + def.w / 2, wr - def.w / 2);
      const pad = def.obstacle ? 2.2 : 0.25;
      const a = x - def.w / 2 - pad;
      const b = x + def.w / 2 + pad;
      if (overlaps(zones, a, b)) continue;
      // Obstacles live on the walking line and only clash with other obstacles; others share the back.
      const clash = placed.filter((p) => !!PROPS[p.kind].obstacle === !!def.obstacle);
      if (clash.some((p) => Math.abs(p.x - x) < (PROPS[p.kind].w + def.w) / 2 + (def.obstacle ? 4 : 0.3))) continue;
      const prop = { id: nextId++, kind, x, z: def.z, room: room.id };
      if (def.interact) { prop.loot = rollLoot(rng, kind, level.threat ?? 0, level.mods); loot++; }
      if (def.obstacle) { prop.obstacle = def.obstacle; prop.x0 = x - def.w / 2; prop.x1 = x + def.w / 2; obstacles++; }
      placed.push(prop);
    }
    room.props = placed.sort((p, q) => p.x - q.x);
  }
}

function placeVents(level, rng) {
  const vents = [];
  for (const room of level.rooms) {
    room.vents = [];
    if (room.type === 'airlock' || room.type === 'cockpit') continue;
    const n = cells(room) >= 4 ? rng.int(1, 2) : 1;
    const zones = clearZones(level, room);
    const [wl, wr] = walkLimits(room);
    for (let i = 0; i < n; i++) {
      for (let t = 0; t < 10; t++) {
        const x = rng.float(wl + 1, wr - 1);
        if (overlaps(zones, x - 0.8, x + 0.8) || room.vents.some((v) => Math.abs(vents[v].x - x) < 3)) continue;
        const ceiling = rng.chance(0.45);
        const vent = { id: vents.length, room: room.id, x, y: ceiling ? room.y1 - 0.25 : room.y0 + 0.45, ceiling, links: [] };
        vents.push(vent);
        room.vents.push(vent.id);
        break;
      }
    }
  }
  // Duct network: each vent links to its two nearest vents in other rooms (within reach).
  for (const v of vents) {
    const near = vents
      .filter((o) => o.room !== v.room)
      .map((o) => ({ o, d: Math.hypot(o.x - v.x, o.y - v.y) }))
      .filter(({ d }) => d < 30)
      .sort((p, q) => p.d - q.d)
      .slice(0, 2);
    for (const { o } of near) {
      if (!v.links.includes(o.id)) v.links.push(o.id);
      if (!o.links.includes(v.id)) o.links.push(v.id);
    }
  }
  level.vents = vents;
}

function placeActors(level, rng) {
  const maxDist = Math.max(...level.rooms.map((r) => r.dist));
  const aliens = [];
  const critters = [];
  for (const room of level.rooms) {
    if (room.type === 'airlock' || room.type === 'cockpit') continue;
    const p = room.dist / maxDist;
    const [wl, wr] = walkLimits(room);
    let n = room.dist < 2 ? 0 : Math.floor(rng.next() * 0.9 + p * 1.5);
    if (room.nest) n = 2 + Math.floor(p * 2.5 + rng.next());
    for (let i = 0; i < n; i++) aliens.push({ room: room.id, x: rng.float(wl + 1, wr - 1), state: 'dormant', nest: room.nest });
    if (rng.chance(0.4)) {
      const k = rng.int(1, 3);
      for (let i = 0; i < k; i++) critters.push({ room: room.id, x: rng.float(wl + 0.5, wr - 0.5) });
    }
  }
  // Fixed hostile budget: trim or top up the sleepers, the rest become the vent reserve.
  const total = Math.round((HOSTILES.BASE + HOSTILES.PER_THREAT * (level.threat ?? 0)) * (level.mods?.hostiles ?? 1));
  const dormantCap = Math.max(0, total - Math.max(HOSTILES.MIN_RESERVE, Math.round(total * (1 - HOSTILES.DORMANT_SHARE))));
  rng.shuffle(aliens);
  aliens.sort((a, b) => Number(b.nest) - Number(a.nest)); // nests keep their sleepers
  aliens.length = Math.min(aliens.length, dormantCap);
  const candidates = level.rooms.filter((r) => r.dist >= 2 && r.type !== 'cockpit');
  while (aliens.length < dormantCap && candidates.length) {
    const room = rng.pick(candidates);
    const [wl, wr] = walkLimits(room);
    aliens.push({ room: room.id, x: rng.float(wl + 1, wr - 1), state: 'dormant' });
  }
  level.hostiles = { total, dormant: aliens.length, reserve: total - aliens.length };
  // Stranded crew hiding deeper in the ship.
  const survivors = [];
  const hideouts = rng.shuffle(level.rooms.filter((r) => r.dist >= 3 && !r.nest && r.type !== 'cockpit' && r.type !== 'reactor'));
  const nSurv = Math.max(0, rng.weighted([[1, 5], [2, 3], [0, 1]]) + (level.mods?.survivors ?? 0) + (level.story?.survivors ?? 0));
  for (const room of hideouts.slice(0, nSurv)) {
    const [wl, wr] = walkLimits(room);
    survivors.push({ room: room.id, x: rng.float(wl + 0.8, wr - 0.8) });
  }
  const air = level.rooms[level.airlock];
  level.spawns = { squad: { room: air.id, x: walkLimits(air)[0] + 1.2 }, aliens, critters, survivors };
}

/**
 * Set pieces for the choose-your-own-adventure moments (sim/encounters.js): a sealed weapons
 * locker and a live crew terminal, on existing props. Own RNG stream: the rest of the ship is
 * generated exactly as before. (Lockers with something inside are found out at runtime.)
 */
function placeEncounters(level, rng) {
  const props = level.rooms.filter((r) => !r.exterior && r.type !== 'airlock' && r.type !== 'cockpit' && r.dist >= 1).flatMap((r) => r.props);
  const cases = rng.shuffle(props.filter((p) => (p.kind === 'weapon_case' || p.kind === 'safe') && p.loot && p.loot.type !== 'ambush'));
  if (cases.length && rng.chance(0.85)) cases[0].encounter = 'armoury';
  const consoles = rng.shuffle(props.filter((p) => p.kind === 'console'));
  if (consoles.length && rng.chance(0.75)) consoles[0].encounter = 'terminal';
}

/**
 * What kind each sleeper is (config ALIEN_TYPES: more of the big and nasty ones deeper in), and
 * where climbers sleep: some up on the ceiling, some on a bulkhead (above the door frame if it has one).
 * Own RNG stream: the rest of the ship is generated exactly as before.
 */
function placeBreeds(level, rng) {
  const maxDist = Math.max(1, ...level.rooms.map((r) => r.dist));
  for (const s of level.spawns.aliens) {
    const room = level.rooms[s.room];
    s.type = pickAlienType(rng, room.dist / maxDist + (level.threat ?? 0) * 0.15);
    const climb = ALIEN_TYPES[s.type].climb;
    if (climb <= 0 || !rng.chance(CRAWL.SLEEP_HIGH * climb)) continue;
    const side = s.x - room.x0 < room.x1 - s.x ? -1 : 1;
    if (rng.chance(0.45)) {
      // On the bulkhead - above the door frame if there's a door in it.
      const low = doorInWall(level, room, side) ? WORLD.DOOR_H + 0.4 : 1.8;
      Object.assign(s, { surface: 'wall', side, x: wallFace(room, side), y: room.y0 + rng.float(low, 4) });
    } else if (ceilingSpans(level, room).some(([a, b]) => s.x > a + 0.5 && s.x < b - 0.5)) {
      Object.assign(s, { surface: 'ceiling', y: room.y1 });
    }
  }
}

/**
 * Now and then a brood mother: one of the sleepers in the deepest nest (on the floor - she's far
 * too heavy for the ceiling). Own RNG stream.
 */
function placeBrood(level, rng) {
  const guard = level.contract?.kind === 'praetorian' || level.mods?.boss === 'praetorian';
  const boss = !guard && (level.contract?.kind === 'queen' || !!level.mods?.boss);
  if (guard) { placePraetorian(level); return; }
  if (!boss && !rng.chance(Math.min(0.8, BROOD.CHANCE + (level.threat ?? 0) * 0.12))) return;
  const nests = level.rooms.filter((r) => r.nest && level.spawns.aliens.some((s) => s.room === r.id)).sort((a, b) => b.dist - a.dist);
  if (boss) {
    // The queen's nest: the hall two decks tall if the ship has one, else the deepest nest, else the deepest room.
    const inside = level.rooms.filter((r) => !r.exterior && r.type !== 'airlock' && r.type !== 'cockpit');
    // (A tall hall right by the airlock would start the boss fight at the door: one further in first.)
    const room = level.rooms.find((r) => r.tall && r.dist >= 3) ?? level.rooms.find((r) => r.tall) ?? nests[0] ?? inside.sort((a, b) => b.dist - a.dist)[0];
    room.nest = true;
    const [wl, wr] = walkLimits(room);
    let s = level.spawns.aliens.find((q) => q.room === room.id);
    if (!s) { s = { room: room.id, x: (wl + wr) / 2, y: room.y0, surface: 'floor', side: 0, type: 'drone' }; level.spawns.aliens.push(s); }
    Object.assign(s, { type: 'queen', surface: 'floor', side: 0, x: Math.min(wr - 2, Math.max(wl + 2, s.x)), y: room.y0 });
    level.boss = { room: room.id, x: s.x, kind: 'queen' };
    return;
  }
  if (!nests.length) return;
  const room = nests[0];
  const s = level.spawns.aliens.find((q) => q.room === room.id);
  const [wl, wr] = walkLimits(room);
  Object.assign(s, { type: 'brood', surface: 'floor', side: 0, x: Math.min(wr - 1.5, Math.max(wl + 1.5, s.x)), y: room.y0 });
}

/**
 * The queen's guard (config ALIEN_TYPES.praetorian / PRAETORIAN, sim/alien.js): the guard ship's
 * boss, in the longest hall aboard that isn't by the airlock - the room for its charge - with the
 * sleepers already there as its escort. No RNG: the hall is the layout's.
 */
export function guardHall(level) {
  const inside = level.rooms.filter((r) => !r.exterior && r.type !== 'airlock' && r.type !== 'cockpit' && r.id !== level.airlock && r.id !== level.dock);
  const far = inside.filter((r) => r.dist >= 3);
  const pool = far.length ? far : inside;
  return pool.sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0) || b.dist - a.dist || a.id - b.id)[0];
}

function placePraetorian(level) {
  const room = guardHall(level);
  if (!room) return;
  room.guard = true;
  const [wl, wr] = walkLimits(room);
  let s = level.spawns.aliens.find((q) => q.room === room.id);
  if (!s) { s = { room: room.id, x: (wl + wr) / 2, y: room.y0, surface: 'floor', side: 0, type: 'drone' }; level.spawns.aliens.push(s); }
  Object.assign(s, { type: 'praetorian', surface: 'floor', side: 0, x: Math.min(wr - 2, Math.max(wl + 2, (wl + wr) / 2)), y: room.y0 });
  level.boss = { room: room.id, x: s.x, kind: 'praetorian' };
}

/**
 * The infected crew (config ALIEN_TYPES.husk / HUSK, sim/alien.js): on the ships whose story has
 * them, husks lie among the dead - on the walking line like the bodies, mostly in the rooms the
 * story put the bodies in - and get up when the squad comes to them. Over and above the hostile
 * budget. Own RNG stream, drawn only on those ships: every other ship is generated exactly as before.
 */
function placeHusks(level, rng) {
  const story = level.story ?? {};
  level.husks = 0;
  if (!story.husks) return;
  const n = rng.int(story.husks[0], story.husks[1]) + ((level.threat ?? 0) >= 2 ? 1 : 0);
  if (n <= 0) return;
  const inside = level.rooms.filter((r) => !r.exterior && r.type !== 'airlock' && r.type !== 'cockpit' && r.dist >= 2 && !r.nest);
  const told = inside.filter((r) => (story.bodyRooms ?? []).includes(r.type));
  const placed = [];
  for (let tries = 0; placed.length < n && tries < n * 8 && inside.length; tries++) {
    const room = rng.pick(told.length && rng.chance(0.75) ? told : inside);
    const x = freeSpot(level, room, PROPS.body.w, rng, true);
    if (x === null || placed.some((s) => s.room === room.id && Math.abs(s.x - x) < PROPS.body.w + 0.6)) continue;
    placed.push({ room: room.id, x, y: room.y0, state: 'dormant', type: 'husk', surface: 'floor', side: 0 });
  }
  level.spawns.aliens.push(...placed);
  level.husks = placed.length;
  // They count among the life signs: sleepers over and above the budget.
  level.hostiles.total += placed.length;
  level.hostiles.dormant += placed.length;
}

/**
 * The contract (gen/contracts.js) made true aboard: its target placed and marked as the
 * objective (the squad walks to it and works it: sim/contract.js), the crew it needs put
 * aboard, the command deck's console left as the objective only for the jobs done there.
 */
function placeContract(level, rng) {
  const c = level.contract;
  if (!c) return;
  let id = Math.max(0, ...level.rooms.flatMap((r) => r.props.map((p) => p.id))) + 1;
  const inside = level.rooms.filter((r) => !r.exterior && r.type !== 'airlock' && r.type !== 'cockpit');
  const byDepth = (rooms) => rooms.slice().sort((a, b) => b.dist - a.dist);
  const place = (room, kind, extra = {}) => {
    const x = freeSpot(level, room, PROPS[kind].w, rng) ?? (() => {
      const filler = room.props.find((p) => FILLER.includes(p.kind));
      if (!filler) return null;
      const fx = filler.x;
      room.props.splice(room.props.indexOf(filler), 1);
      return fx;
    })();
    if (x === null) return null;
    const p = { id: id++, kind, x, z: PROPS[kind].z, room: room.id, ...extra };
    room.props.push(p);
    room.props.sort((a, b) => a.x - b.x);
    return p;
  };
  const console_ = level.rooms[level.objective.room].props.find((p) => p.kind === 'control_panel');
  // Rooms the squad can walk into without a keycard or a cutter (placeOddities locks storerooms and welds a medbay).
  const open = (r) => r.locked === undefined && r.sealed === undefined;
  const target = (p) => { level.objective = { room: p.room, x: p.x - 0.4 }; if (console_) console_.objective = false; };
  switch (c.kind) {
    case 'reactor': {
      // The reactor room (else engineering, else the deepest room), its clutter cleared for the core if need be.
      let p = null;
      for (const room of [...byDepth(inside.filter((r) => r.type === 'reactor' && open(r))), ...byDepth(inside.filter((r) => r.type === 'engineering' && open(r))), ...byDepth(inside.filter((r) => r.type !== 'reactor' && r.type !== 'engineering' && open(r))), ...byDepth(inside.filter((r) => !open(r)))]) {
        const clutter = room.props.filter((q) => !q.encounter && !q.loot && !q.obstacle && q.kind !== 'body' && q.kind !== 'reactor');
        for (let k = 0; k <= clutter.length && !p; k++) {
          p = place(room, 'reactor', { objective: true, contract: true, label: 'Reactor core' });
          if (!p && k < clutter.length) room.props.splice(room.props.indexOf(clutter[k]), 1);
        }
        if (p) break;
      }
      if (p) target(p); else Object.assign(c, CONTRACTS.uplink, { kind: 'uplink' });
      return;
    }
    case 'beacon': {
      // The deepest nest with room for it; failing every nest, the deepest room that has.
      let p = null;
      for (const room of [...byDepth(inside.filter((r) => r.nest && open(r))), ...byDepth(inside.filter((r) => !r.nest && open(r))), ...byDepth(inside.filter((r) => !open(r)))]) {
        p = place(room, 'beacon_site', { objective: true, contract: true });
        if (p) { room.nest = true; break; }
      }
      if (p) target(p); else Object.assign(c, CONTRACTS.uplink, { kind: 'uplink' });
      return;
    }
    case 'rescue': case 'escort': {
      const need = c.kind === 'rescue' ? c.crew : 1;
      const sv = level.spawns.survivors;
      const taken = new Set(sv.map((s) => s.room));
      // (Somewhere the squad can reach without a key: not a storeroom, not the sealed medbay.)
      const rooms = byDepth(inside.filter((r) => r.dist >= 2 && !r.nest && r.type !== 'reactor' && r.locked === undefined && r.sealed === undefined && !taken.has(r.id)));
      while (sv.length < need && rooms.length) {
        const r = rooms.splice(rng.int(0, Math.min(rooms.length - 1, 3)), 1)[0];
        const [wl, wr] = walkLimits(r);
        sv.push({ room: r.id, x: rng.float(wl + 0.8, wr - 0.8) });
      }
      if (c.kind === 'rescue') c.crew = Math.min(c.crew, sv.length);
      else {
        const deep = sv.slice().sort((a, b) => level.rooms[b.room].dist - level.rooms[a.room].dist)[0];
        if (deep) { deep.vip = true; c.vipName = rng.pick(CREW); } else Object.assign(c, CONTRACTS.uplink, { kind: 'uplink' });
      }
      if (console_) console_.objective = false;
      return;
    }
    case 'queen': case 'praetorian':
      if (console_) console_.objective = false;
      return;
    default: // uplink, blackbox: the command deck's console
  }
}

/**
 * A clear stretch of floor w metres wide (clear of door approaches and ladder feet), or null. Along
 * the back wall it has to miss the other props; a body on the deck in front only the wreckage on
 * the walking line and the other bodies.
 */
function freeSpot(level, room, w, rng, front = false, span = null) {
  const zones = clearZones(level, room);
  let [wl, wr] = walkLimits(room);
  if (span) { wl = Math.max(wl, span[0] - w / 2); wr = Math.min(wr, span[1] + w / 2); } // only within [from x, to x]
  if (wr - wl < w + 1) return null;
  for (let t = 0; t < 24; t++) {
    const x = rng.float(wl + w / 2 + 0.3, wr - w / 2 - 0.3);
    if (overlaps(zones, x - w / 2 - 0.25, x + w / 2 + 0.25)) continue;
    if (room.props.some((p) => (!front || PROPS[p.kind].obstacle || p.kind === 'body') && Math.abs(p.x - x) < (PROPS[p.kind].w + w) / 2 + 0.3)) continue;
    return x;
  }
  return null;
}

// Back-wall clutter a set piece can stand in place of when a room has no space left.
const FILLER = ['barrel', 'bigcrate', 'shelf', 'bunk', 'table'];

/**
 * The rest of the ship's set pieces (sim/encounters.js): a sentry turret to hack, the medbay
 * autodoc, egg clusters in nests, a cryo pod, dead crew - one of them carrying the keycard to a
 * locked storeroom off the route, with something worth the trouble inside (a door that can always
 * be cut through instead). Own RNG stream.
 */
function placeOddities(level, rng) {
  let id = Math.max(0, ...level.rooms.flatMap((r) => r.props.map((p) => p.id))) + 1;
  const threat = level.threat ?? 0;
  const add = (room, kind, extra = {}) => {
    const front = kind === 'body';
    const x = freeSpot(level, room, PROPS[kind].w, rng, front);
    if (x === null) {
      // A crowded room: it takes the place of some clutter.
      const filler = !front && room.props.find((p) => FILLER.includes(p.kind) && PROPS[p.kind].w >= PROPS[kind].w * 0.8);
      if (!filler) return null;
      Object.assign(filler, { kind, z: PROPS[kind].z, ...extra });
      return filler;
    }
    const p = { id: id++, kind, x, z: PROPS[kind].z, room: room.id, ...extra };
    room.props.push(p);
    room.props.sort((a, b) => a.x - b.x);
    return p;
  };
  const inside = level.rooms.filter((r) => !r.exterior && r.type !== 'airlock' && r.type !== 'cockpit');
  const pick = (rooms) => (rooms.length ? rng.pick(rooms) : null);
  // The odds: the defaults, the hull class's own (gen/classes.js oddities), then the story's (gen/stories.js).
  const story = level.story ?? {};
  const C = HULL_CLASSES[level.cls]?.oddities ?? {};
  const O = { turret: 0.55, cryopod: 0.45, storeroom: 0.6, ...C, ...(story.oddities ?? {}), pods: { ...(C.pods ?? {}), ...(story.oddities?.pods ?? {}) } };
  const relicsHere = new Set(); // (no relic twice in one ship)
  // A sentry gun on standby.
  if (rng.chance(O.turret)) {
    const room = pick(inside.filter((r) => r.dist >= 2 && !r.nest && ['armory', 'engineering', 'storage', 'cargo', 'corridor', 'barracks', 'magazine', 'promenade', 'ore_hold', 'refinery'].includes(r.type)));
    if (room) add(room, 'turret', { encounter: 'turret' });
  }
  // Every medbay's first bed is an autodoc.
  for (const r of inside.filter((q) => q.type === 'medbay')) {
    const bed = r.props.find((p) => p.kind === 'medbed');
    if (bed) bed.encounter = 'autodoc';
  }
  // Eggs in the nests.
  for (const r of inside.filter((q) => q.nest)) if (rng.chance(story.eggs ?? 0.7)) add(r, 'eggs', { encounter: 'eggs' });
  // A cryo pod: someone (or something) put on ice - what, depends on the ship.
  if (rng.chance(O.cryopod)) {
    const room = pick(inside.filter((r) => r.dist >= 2 && !r.nest && ['medbay', 'quarters', 'storage', 'lab', 'specimens', 'barracks'].includes(r.type)));
    const pod = rng.weighted(Object.entries(POD).map(([k, w]) => [k, w * (O.pods[k] ?? 1)]));
    // (A sealed cache holds salvage - or, now and then, a relic: meta/relics.js.)
    const cache = pod === 'cache' ? (rng.chance(0.3) ? { type: 'relic', key: rollRelic(rng, relicsHere) } : { type: 'treasure', item: rollTreasure(rng, threat) }) : null;
    if (room) add(room, 'cryopod', { encounter: 'cryopod', pod, ...(cache ? { loot: cache } : {}) });
  }
  // A field workshop: one modification for every weapon, the squad's pick of three (sim/fieldmods.js).
  if (rng.chance(O.workbench ?? 0.7)) {
    const room = pick(inside.filter((r) => r.dist >= 1 && !r.nest && ['engineering', 'armory', 'cargo', 'storage', 'magazine', 'reactor', 'drill_bay', 'refinery'].includes(r.type)));
    if (room) add(room, 'workbench', { encounter: 'workbench' });
  }
  // A locked storeroom off the route, and the dead crewman with its keycard on the way there.
  if (rng.chance(O.storeroom)) {
    const side = pick(inside.filter((r) => r.dist >= 2 && !r.nest && r.type !== 'reactor' && !level.mainPath.includes(r.id)
      && r.portals.length === 1 && level.portals[r.portals[0]].kind === 'door'));
    const before = side && pick(inside.filter((r) => level.mainPath.includes(r.id) && r.dist >= 1 && r.dist < side.dist));
    if (side && before && add(before, 'body', { loot: { type: 'keycard' } })) {
      const door = level.portals[side.portals[0]];
      door.locked = true;
      side.locked = door.id;
      const prize = rng.chance(0.35) ? { type: 'relic', key: rollRelic(rng, relicsHere) }
        : (O.prize ? O.prize === 'weapon' : rng.chance(0.5)) ? { type: 'weapon', item: rollWeapon(rng, { luck: 1.1 + threat * 0.15 }) } : { type: 'treasure', item: rollTreasure(rng, threat + 1) };
      const box = side.props.find((p) => p.loot && p.loot.type !== 'ambush');
      if (box) box.loot = prize;
      else if (!add(side, 'safe', { loot: prize })) {
        // Packed wall to wall: the strongbox stands where the widest bit of clutter did.
        const spot = side.props.filter((p) => !p.loot && !p.encounter).sort((a, b) => PROPS[b.kind].w - PROPS[a.kind].w)[0];
        if (spot) Object.assign(spot, { kind: 'safe', z: PROPS.safe.z, loot: prize });
      }
    }
  }
  // The crew who didn't make it - where the story put them, carrying what it says.
  const [b0, b1] = story.bodies ?? [1, 3];
  for (let i = rng.int(b0, b1); i > 0; i--) {
    const where = inside.filter((r) => r.dist >= 1 && !r.nest && (!story.near || r.dist <= 3));
    const told = where.filter((r) => (story.bodyRooms ?? []).includes(r.type));
    const room = pick(told.length && rng.chance(0.75) ? told : where);
    if (room) add(room, 'body', { loot: story.bodyLoot ? storyLoot(rng, rng.pick(story.bodyLoot), threat, level.mods) : rollLoot(rng, 'body', threat, level.mods) });
  }
  // A quarantine: the medbay welded itself shut from inside (a door off the route; a charge cuts it).
  if (story.weld) {
    const sealed = pick(inside.filter((r) => r.type === story.weld && !level.mainPath.includes(r.id) && r.portals.some((pid) => level.portals[pid].kind === 'door')));
    const door = sealed && level.portals[sealed.portals.find((pid) => level.portals[pid].kind === 'door')];
    if (door && !door.outer && !door.locked) { door.welded = true; sealed.sealed = door.id; }
  }
}

/** What a story's dead carry. */
function storyLoot(rng, kind, threat, mods = {}) {
  switch (kind) {
    case 'weapon': return { type: 'weapon', item: rollWeapon(rng, { luck: 0.3 + threat * 0.15 + (mods.luck ?? 0) }) };
    case 'treasure': return { type: 'treasure', item: rollTreasure(rng, threat) };
    case 'credits': return { type: 'credits', amount: rng.int(2, 12) * 5 };
    case 'ammo': return { type: 'ammo', amount: rng.int(3, 8) * 10 };
    case 'medkit': return { type: 'medkit', amount: 35 };
    case 'stim': return { type: 'stim', amount: 1 };
    case 'food': return { type: 'food' };
    default: return { type: 'empty' };
  }
}

/**
 * Food and energy drinks (refill the squad's energy for high alert): some of the containers
 * that would have been empty, a few credit stashes and medicine cabinets. Own RNG stream.
 */
function placeRations(level, rng) {
  for (const room of level.rooms) {
    for (const p of room.props) {
      const t = p.loot?.type;
      const odds = t === 'empty' ? 0.75 : t === 'credits' ? 0.3 : p.kind === 'cabinet' && t === 'medkit' ? 0.3 : 0;
      if (odds && rng.chance(odds)) p.loot = { type: rng.chance(0.55) ? 'food' : 'drink' };
    }
  }
}

/**
 * Ship events (sim/shipevents.js): things that go wrong aboard while the squad is there. None
 * of them runs on a clock - each starts when the squad gets somewhere and then waits for them:
 *   power     a deck's power fails when the squad first reaches it; a console on that deck is
 *             the junction that brings it back
 *   fire      a door on the way catches fire when the squad enters a room next to it
 *   distress  a survivor radios in from deep in the ship once the squad has seen a few rooms
 * Own RNG stream. Ships with a matching modifier lean toward their event.
 */
function placeEvents(level, rng) {
  level.events = [];
  const m = level.mods ?? {};
  const want = rng.weighted([[0, 2], [1, 5], [2, 3]]);
  const lean = level.story?.events ?? {};
  const pool = [['power', (m.blackout ? 0.3 : 1.2) * (lean.power ?? 1)], ['fire', (m.volatile ? 2 : 1) * (lean.fire ?? 1)], ['distress', (m.refugees ? 2 : 1) * (lean.distress ?? 1)]];
  const maxDist = Math.max(...level.rooms.map((r) => r.dist));
  const deep = (r) => !r.exterior && r.dist >= 2 && r.type !== 'cockpit' && r.type !== 'airlock';
  for (let i = 0; i < want && pool.length; i++) {
    const kind = rng.weighted(pool);
    pool.splice(pool.findIndex(([k]) => k === kind), 1);
    if (kind === 'power') {
      const decks = [...new Set(level.rooms.filter(deep).map((r) => r.deck))];
      const options = decks.map((d) => {
        const rooms = level.rooms.filter((r) => r.deck === d && !r.exterior && r.type !== 'airlock');
        const consoles = rooms.filter(deep).flatMap((r) => r.props.filter((p) => p.kind === 'console' && !p.encounter));
        return { d, rooms, consoles };
      }).filter((o) => o.consoles.length && o.rooms.filter(deep).length >= 2);
      if (!options.length) continue;
      const o = rng.pick(options);
      const junction = rng.pick(o.consoles);
      junction.junction = true;
      level.events.push({ kind: 'power', deck: o.d, rooms: o.rooms.map((r) => r.id), junction: { room: junction.room, prop: junction.id } });
    } else if (kind === 'fire') {
      const onPath = (p) => level.mainPath.some((r, j) => (r === p.a && level.mainPath[j + 1] === p.b) || (r === p.b && level.mainPath[j + 1] === p.a));
      const doors = level.portals.filter((p) => p.kind === 'door' && !p.outer && !p.airlock && deep(level.rooms[p.a]) && deep(level.rooms[p.b]));
      if (!doors.length) continue;
      const p = rng.weighted(doors.map((q) => [q, onPath(q) ? 3 : 1]));
      level.events.push({ kind: 'fire', portal: p.id, rooms: [p.a, p.b] });
    } else {
      const rooms = level.rooms.filter((r) => deep(r) && !r.nest && r.dist >= Math.max(3, maxDist - 3));
      if (!rooms.length) continue;
      const r = rng.pick(rooms);
      const [wl, wr] = walkLimits(r);
      level.events.push({ kind: 'distress', room: r.id, x: rng.float(wl + 0.8, wr - 0.8), after: rng.int(3, 5) });
    }
  }
}

/**
 * The ship's horde (sim/director.js - noise brings it, if anything does): how many. On top of the
 * ship's usual hostile budget and apart from the vent reserve (the ambushes never draw on it), but
 * the life signs count it from the start. Scaled with the Enemies difficulty; none with hordes
 * off. Own RNG stream.
 */
function placeHorde(level, rng) {
  const roll = (HORDE.SIZE + HORDE.PER_THREAT * (level.threat ?? 0) + rng.int(0, 4)) * (level.mods?.hostiles ?? 1);
  const size = level.mods?.hordes === 0 ? 0 : Math.min(HORDE.MAX, Math.round(roll)); // hordes off (meta/difficulty.js)
  level.horde = { size };
  level.hostiles.total += size;
}

// Containers that held nothing much give way to a Defend kit (rations stay: high alert needs them).
const SPARE = new Set(['empty', 'credits', 'ammo']);

/**
 * Where the squad walks on the straight way from the airlock to the command deck (the route its
 * orders take - nav/graph.js, locked doors avoided): for each room on it, the stretch of floor
 * crossed, [from x, to x].
 */
function wayThrough(level) {
  const start = level.spawns.squad;
  const route = new NavGraph(level).route(start, level.objective, { blocked: (pid) => level.portals[pid].locked });
  const stretch = new Map();
  let room = start.room;
  let x = start.x;
  const cover = (r, a, b) => {
    const [u, v] = stretch.get(r) ?? [Infinity, -Infinity];
    stretch.set(r, [Math.min(u, a, b), Math.max(v, a, b)]);
  };
  for (const step of route?.steps ?? []) {
    if (step.type === 'walk') { cover(step.room, x, step.x); room = step.room; x = step.x; }
    else if (step.type === 'portal') { room = step.to; x = portalEnds(level, level.portals[step.portal])[room].x; cover(room, x, x); }
  }
  return stretch;
}

/**
 * Defend kits (sim/world.js deployDefence) beyond the one the squad carries: DEFEND.WAY in
 * containers beside its way to the command deck (so it passes them whatever its orders) - in a
 * supply crate set down there if nothing on the way has room - and DEFEND.EXTRA anywhere aboard.
 * Own RNG stream.
 */
function placeDefences(level, rng) {
  const way = wayThrough(level);
  const passed = (r, p) => way.has(r.id) && p.x >= way.get(r.id)[0] - 0.8 && p.x <= way.get(r.id)[1] + 0.8;
  const taken = new Set();
  const boxes = (ok) => level.rooms.filter((r) => r.dist >= 1)
    .flatMap((r) => r.props.filter((p) => SPARE.has(p.loot?.type) && !taken.has(p) && ok(r, p)));
  const put = (list) => {
    if (!list.length) return false;
    const p = rng.pick(list);
    p.loot = { type: 'defend' };
    taken.add(p);
    return true;
  };
  let id = Math.max(0, ...level.rooms.flatMap((r) => r.props.map((p) => p.id))) + 1;
  const crate = (ok) => {
    for (const r of rng.shuffle(level.rooms.filter((q) => q.dist >= 1 && way.has(q.id) && q.type !== 'airlock' && q.type !== 'cockpit' && ok(q)))) {
      const x = freeSpot(level, r, PROPS.crate.w, rng, false, way.get(r.id));
      if (x === null) continue;
      const p = { id: id++, kind: 'crate', x, z: PROPS.crate.z, room: r.id, loot: { type: 'defend' } };
      r.props.push(p);
      r.props.sort((a, b) => a.x - b.x);
      taken.add(p);
      return true;
    }
    return false;
  };
  for (let i = 0; i < DEFEND.WAY; i++) if (!put(boxes(passed)) && !crate(() => true)) put(boxes(() => true));
  for (let i = 0; i < DEFEND.EXTRA; i++) put(boxes(() => true));
}

/**
 * Weak bulkheads (sim/hazards.js, encounter 'breach'): a solid wall between two neighbouring rooms
 * that are a long way apart by the doors - a charge (or a blast against it) opens a shortcut the
 * ship never had. One or two per ship, the longest detours favoured; never into the airlock or
 * the command deck.
 */
function placeBreaches(level, rng) {
  level.breaches = [];
  const cands = [];
  for (let d = 0; d < level.decks; d++) {
    const rooms = level.rooms.filter((r) => r.deck === d && !r.exterior).sort((p, q) => p.x0 - q.x0);
    for (let i = 0; i + 1 < rooms.length; i++) {
      const a = rooms[i];
      const b = rooms[i + 1];
      if (a.type === 'airlock' || b.type === 'airlock' || a.id === level.objective.room || b.id === level.objective.room) continue;
      if (Math.abs(a.x1 - b.x0) > 0.01) continue; // a hall's void lies between them
      if (level.portals.some((p) => p.kind === 'door' && p.a === a.id && p.b === b.id)) continue;
      const far = bfs(level.rooms, level.portals, a.id).dist[b.id];
      if (far >= 4) cands.push({ a: a.id, b: b.id, x: a.x1, deck: d, far });
    }
  }
  const want = Math.min(cands.length, level.rooms.length > 20 ? 2 : 1);
  for (let k = 0; k < want; k++) {
    const pick = rng.weighted(cands.map((c, i) => [i, c.far * c.far]));
    const c = cands.splice(pick, 1)[0];
    level.breaches.push({ id: k, a: c.a, b: c.b, x: c.x, deck: c.deck, far: c.far, open: false, weak: true });
  }
  placeWalls(level);
}

/**
 * Every other solid bulkhead between two rooms on a deck (sim/world.js damageWall): a wall with
 * hit points (config WALLS) that enough blast damage brings down into a doorway. The ids follow
 * the weak bulkheads' - physics, the render and world.breach key both by the one id. The
 * airlock's walls never go; nor does one the deck's void (a hall two decks tall) lies behind.
 */
function placeWalls(level) {
  level.walls = [];
  let id = level.breaches.length;
  for (let d = 0; d < level.decks; d++) {
    const rooms = level.rooms.filter((r) => r.deck === d && !r.exterior).sort((p, q) => p.x0 - q.x0);
    for (let i = 0; i + 1 < rooms.length; i++) {
      const a = rooms[i];
      const b = rooms[i + 1];
      if (a.type === 'airlock' || b.type === 'airlock') continue;
      if (Math.abs(a.x1 - b.x0) > 0.01) continue;
      if (level.portals.some((p) => p.kind === 'door' && p.a === a.id && p.b === b.id)) continue;
      if (level.breaches.some((w) => w.a === a.id && w.b === b.id)) continue;
      level.walls.push({ id: id++, a: a.id, b: b.id, x: a.x1, deck: d, hp: WALLS.HP, maxHp: WALLS.HP, open: false });
    }
  }
}

/**
 * The lamps along each room's back wall (render/levelView.js hangs the fixtures; sim/hazards.js
 * makeLamps makes them targets): one every 6 m, a little off the module's centre, in two rows
 * in a hall two decks tall. Placed here so the sim and the render agree on where they hang.
 */
function placeLamps(level, rng) {
  let id = 0;
  for (const room of level.rooms) {
    room.lamps = [];
    if (room.exterior) continue;
    const rows = room.tall ? [room.y0, room.y0 + WORLD.DECK_H] : [room.y0];
    for (const ry of rows) {
      for (let x = room.x0 + 3; x < room.x1 - 1; x += 6) room.lamps.push({ id: id++, x: x + rng.float(-0.6, 0.6), y: ry, room: room.id });
    }
  }
}

/**
 * The deck plating that can go (config FLOORS; sim/hazards.js explode -> world.damageFloor): the
 * floor of every room with a room directly below it, in panels W wide, each with hit points of
 * its own. A panel keeps clear of the shafts through that slab, of the walls either side (there
 * has to be room to land below), and of whatever stands on it (nothing floats over the hole).
 * Nothing rolls here: the panels are the same whatever else the ship holds. One id space of their own.
 */
function placeFloors(level) {
  level.floors = [];
  let id = 0;
  for (const room of level.rooms) {
    if (room.exterior || room.deck === 0 || room.type === 'airlock') continue;
    const y = room.y0;
    const shafts = level.portals.filter((p) => p.kind !== 'door' && Math.abs(p.yHigh - y) < 0.01).map(shaftOpening);
    const props = room.props.map((p) => [p.x0 ?? p.x - (PROPS[p.kind]?.w ?? 1) / 2, p.x1 ?? p.x + (PROPS[p.kind]?.w ?? 1) / 2]);
    const clear = (zones, a, b, pad) => !zones.some(([u, v]) => a < v + pad && b > u - pad);
    const [al, ar] = walkLimits(room);
    for (const below of level.rooms) {
      if (below.exterior || below.tall || below.deck !== room.deck - 1 || below.type === 'airlock') continue;
      const [bl, br] = walkLimits(below);
      const x0 = Math.max(al, bl) + 0.4;
      const x1 = Math.min(ar, br) - 0.4;
      for (let x = x0; x + FLOORS.W <= x1 + 1e-6; x += FLOORS.W) {
        if (!clear(shafts, x, x + FLOORS.W, 0.6) || !clear(props, x, x + FLOORS.W, 0.3)) continue;
        level.floors.push({ id: id++, room: room.id, below: below.id, x0: x, x1: x + FLOORS.W, x: x + FLOORS.W / 2, y, deck: room.deck, hp: FLOORS.HP, maxHp: FLOORS.HP, open: false });
      }
    }
  }
}

export function populate(level, rngFor) {
  assignTypes(level, rngFor('types'));
  placeProps(level, rngFor('props'));
  placeVents(level, rngFor('vents'));
  placeActors(level, rngFor('actors'));
  placeEncounters(level, rngFor('encounters'));
  placeBreeds(level, rngFor('breeds'));
  placeBrood(level, rngFor('brood'));
  placeRations(level, rngFor('rations'));
  placeOddities(level, rngFor('oddities'));
  placeContract(level, rngFor('contract'));
  placeEvents(level, rngFor('events'));
  placeBreaches(level, rngFor('breaches'));
  placeLamps(level, rngFor('lamps'));
  placeHorde(level, rngFor('horde'));
  placeDefences(level, rngFor('defences'));
  placeHusks(level, rngFor('husks'));
  placeFloors(level); // last: it keeps clear of everything placed above
  return level;
}
