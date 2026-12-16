// Breakable floors. The deck plating of every room with a room below it is panels with hit
// points (gen/populate.js placeFloors, config FLOORS); a blast on the deck tears at them
// (sim/hazards.js explode -> world.damageFloor), and a panel with nothing left gives way
// (world.holeFloor -> gen/level.js openFloor): the slab's collider and solid make way for the
// pieces either side, a one-way 'hole' portal joins the rooms (nav/graph.js), whoever stood over
// it falls, and the squad can drop through it on purpose - one at a time, as on a ladder.
import { beforeAll, describe, expect, it } from 'vitest';
import { FLOORS, WORLD } from '../src/core/config.js';
import { CLASS_KEYS, seedCode } from '../src/gen/classes.js';
import { walkLimits } from '../src/gen/layout.js';
import { ceilingSpans, generateLevel, shaftOpening } from '../src/gen/level.js';
import { PROPS } from '../src/gen/templates.js';
import { initPhysics } from '../src/physics/physics.js';
import { BLAST } from '../src/sim/hazards.js';
import { World } from '../src/sim/world.js';
import { LevelView } from '../src/render/levelView.js';

const STEP = 1 / 60;
beforeAll(async () => { await initPhysics(); });
function until(w, pred, s) {
  for (let i = 0; i < s * 60 && w.status === 'playing'; i++) { w.step(STEP); if (pred()) return true; }
  return false;
}
const onFoot = (m) => m.mode === 'walk' || m.mode === 'crouch';
/** A ship (a seed, or a level already generated) with nothing hunting on it, stepped once (the physics answers no query before). */
function calm(ship, opts = {}) {
  const w = new World(typeof ship === 'string' ? generateLevel(ship) : ship, { params: { god: true }, ...opts });
  for (const a of w.aliens) { a.alive = false; w.physics.removeHitbox(a); }
  w.reserve = 0;
  w.director.hordeSize = 0;
  w.step(STEP);
  return w;
}
const seeds = [...Array.from({ length: 24 }, (_, i) => `FL${i}`), ...CLASS_KEYS.map((k) => seedCode(k, 'FL'))];
const withFloor = (test = () => true) => {
  for (const s of seeds) { const L = generateLevel(s); if (L.floors.length && test(L)) return L; }
  throw new Error('no ship with a deck panel to blow through');
};
/** Blasts on the panel until it goes (a barrel's worth each; config FLOORS.HP takes two or three). */
function blowThrough(w, f, max = 6) {
  for (let i = 0; i < max && !f.open; i++) w.hazards.explode(f.x, f.y + 0.6, null, { fire: false });
  return f.open;
}

describe('deck panels that can go', () => {
  it('every room with a room below it has them - clear of the shafts, the walls either side and whatever stands on them; the airlock and the halls never', () => {
    let panels = 0;
    let mirrored = 0;
    for (const s of seeds) {
      const L = generateLevel(s);
      expect(Array.isArray(L.floors)).toBe(true);
      expect(new Set(L.floors.map((f) => f.id)).size).toBe(L.floors.length);
      expect(L.portals.some((p) => p.kind === 'hole')).toBe(false); // none until one is blown
      if (L.mirror) mirrored++;
      for (const f of L.floors) {
        panels++;
        const room = L.rooms[f.room];
        const below = L.rooms[f.below];
        expect(room.deck).toBeGreaterThan(0);
        expect(below.deck).toBe(room.deck - 1);
        expect(room.type).not.toBe('airlock');
        expect(below.type).not.toBe('airlock');
        expect(below.tall).toBeFalsy();
        expect(f.y).toBeCloseTo(room.y0, 5);
        expect(f.x1 - f.x0).toBeCloseTo(FLOORS.W, 5);
        expect(f.x).toBeCloseTo((f.x0 + f.x1) / 2, 5);
        expect(f.hp).toBe(FLOORS.HP);
        expect(f.open).toBe(false);
        // Room to stand on either deck, and to land below.
        const [al, ar] = walkLimits(room);
        const [bl, br] = walkLimits(below);
        expect(f.x0).toBeGreaterThanOrEqual(Math.max(al, bl) - 1e-6);
        expect(f.x1).toBeLessThanOrEqual(Math.min(ar, br) + 1e-6);
        // Not where a ladder or stairs already go through the slab, nor under a prop.
        for (const p of L.portals.filter((q) => q.kind !== 'door' && Math.abs(q.yHigh - f.y) < 0.01)) {
          const [h0, h1] = shaftOpening(p);
          expect(f.x0 >= h1 + 0.6 - 1e-6 || f.x1 <= h0 - 0.6 + 1e-6).toBe(true);
        }
        for (const p of room.props) {
          const [p0, p1] = [p.x0 ?? p.x - PROPS[p.kind].w / 2, p.x1 ?? p.x + PROPS[p.kind].w / 2];
          expect(f.x0 >= p1 + 0.3 - 1e-6 || f.x1 <= p0 - 0.3 + 1e-6).toBe(true);
        }
        // One slab solid carries it, whole.
        expect(L.solids.some((q) => q.kind === 'slab' && Math.abs(q.y1 - f.y) < 0.01 && q.x0 <= f.x0 + 0.01 && q.x1 >= f.x1 - 0.01)).toBe(true);
      }
    }
    expect(panels).toBeGreaterThan(50);
    expect(mirrored).toBeGreaterThan(0);
  });

  it('the goldens: nothing about a ship changes until a panel goes (no colliders, no rolls)', () => {
    const L = generateLevel('A1');
    const w = calm(L);
    expect(w.level.floors.length).toBeGreaterThan(0);
    const n = w.physics.world.colliders.len();
    const L2 = generateLevel('A1');
    expect(L2.floors.map((f) => [f.room, f.below, f.x0])).toEqual(L.floors.map((f) => [f.room, f.below, f.x0]));
    w.step(STEP);
    expect(w.physics.world.colliders.len()).toBe(n);
  });

  it('a blast on the deck hurts the panel under it; enough of them and it gives way into a hole to the room below', () => {
    const L = withFloor();
    const w = calm(L);
    const f = L.floors[0];
    const above = L.rooms[f.room];
    const below = L.rooms[f.below];
    const hits = [];
    let hole = null;
    w.on('floor-hit', (ev) => hits.push(ev));
    w.on('floor-hole', (ev) => { hole = ev; });
    // Through the slab before? No: a ray down from the deck stops at it.
    expect(w.physics.raycast(f.x, f.y + 1, 0, -1, 2)).not.toBeNull();
    w.hazards.explode(f.x, f.y + 0.6, null, { fire: false });
    expect(hits.some((h) => h.floor === f)).toBe(true);
    expect(f.hp).toBeLessThan(FLOORS.HP);
    expect(f.hp).toBeGreaterThan(0); // one barrel never does it
    expect(f.open).toBe(false);
    expect(hole).toBeNull();
    const nSolids = L.solids.length;
    const nPortals = L.portals.length;
    expect(blowThrough(w, f)).toBe(true);
    expect(f.hp).toBe(0);
    expect(hole.floor).toBe(f);
    expect(hole.below).toBe(below);
    // A portal 'hole': the room below is `a` (as the lower room of a ladder), the room above `b`.
    const p = L.portals[L.portals.length - 1];
    expect(hole.portal).toBe(p);
    expect(p.kind).toBe('hole');
    expect(p.a).toBe(below.id);
    expect(p.b).toBe(above.id);
    expect(p.x).toBeCloseTo(f.x, 5);
    expect([p.yLow, p.yHigh]).toEqual([below.y0, above.y0]);
    expect(above.portals).toContain(p.id);
    expect(below.portals).toContain(p.id);
    expect(L.portals.filter((q) => q.kind === 'hole')).toHaveLength(L.portals.length - nPortals);
    // The slab solid is the pieces either side now: nothing covers the hole.
    expect(L.solids.length).toBeGreaterThanOrEqual(nSolids);
    expect(L.solids.some((q) => q.kind === 'slab' && Math.abs(q.y1 - f.y) < 0.01 && q.x0 < f.x1 - 0.01 && q.x1 > f.x0 + 0.01)).toBe(false);
    expect(L.solids.some((q) => q.kind === 'slab' && Math.abs(q.y1 - f.y) < 0.01 && Math.abs(q.x1 - f.x0) < 0.01)).toBe(true);
    expect(L.solids.some((q) => q.kind === 'slab' && Math.abs(q.y1 - f.y) < 0.01 && Math.abs(q.x0 - f.x1) < 0.01)).toBe(true);
    w.step(STEP);
    expect(w.physics.raycast(f.x, f.y + 1, 0, -1, 2)).toBeNull(); // straight down through it
    expect(w.physics.raycast(f.x0 - 0.3, f.y + 1, 0, -1, 2)).not.toBeNull(); // the plating beside it holds
    expect(w.physics.raycast(f.x1 + 0.3, f.y + 1, 0, -1, 2)).not.toBeNull();
    // Down through it on the nav graph; never up (that's for what climbs).
    const down = w.nav.route({ room: above.id, x: f.x - 1 }, { room: below.id, x: f.x + 1 });
    expect(down.steps.filter((s) => s.type === 'portal')).toEqual([{ type: 'portal', portal: p.id, from: above.id, to: below.id }]);
    const up = w.nav.route({ room: below.id, x: f.x }, { room: above.id, x: f.x });
    expect(up?.steps.some((s) => s.type === 'portal' && s.portal === p.id) ?? false).toBe(false);
    const na = w.nav.nodes.find((n) => n.room === below.id && Math.abs(n.x - f.x) < 1e-6 && n.link.some((l) => l.step.portal === p.id));
    expect(na.link.find((l) => l.step.portal === p.id).ventOnly).toBe(true);
    // The ceiling below has an opening where the panel was (a crawler can't cross it).
    expect(ceilingSpans(L, below).some(([a, b]) => a < f.x && b > f.x)).toBe(false);
    expect(w.journal.entries.some((e) => /Deck gives way/.test(e.text))).toBe(true);
    // Once.
    expect(w.holeFloor(f)).toBe(false);
    expect(w.damageFloor(f, 100)).toBe(false);
    const n = hits.filter((h) => h.floor === f).length;
    w.hazards.explode(f.x, f.y + 0.6, null, { fire: false });
    expect(hits.filter((h) => h.floor === f)).toHaveLength(n);
  });

  it('a blast on another deck, or too far off along it, does nothing to a panel', () => {
    const L = withFloor();
    const w = calm(L);
    const f = L.floors[0];
    w.hazards.explode(f.x, f.y - WORLD.DECK_H + 0.6, null, { fire: false }); // the deck below: the ceiling takes nothing
    w.hazards.explode(f.x, f.y + WORLD.DECK_H + 0.6, null, { fire: false }); // the deck above
    w.hazards.explode(f.x1 + BLAST.RADIUS + 0.5, f.y + 0.6, null, { fire: false });
    expect(f.hp).toBe(FLOORS.HP);
    expect(f.open).toBe(false);
  });
});

describe('down through it', () => {
  it('the squad drops through a hole on its way, one at a time, and every man takes the landing', () => {
    const L = withFloor();
    const w = calm(L, { params: { god: false } });
    const f = L.floors[0];
    const above = L.rooms[f.room];
    const below = L.rooms[f.below];
    expect(w.holeFloor(f)).toBe(true);
    const landed = [];
    const asked = [];
    w.on('landed', (ev) => landed.push(ev.marine));
    w.on('decision', (d) => asked.push(d));
    const hp0 = new Map(w.squad.order.map((m) => [m, m.hp]));
    // Up to the edge first (the standing orders take the hole, the way on), then the room below.
    w.doctrine.moveTo(above.id, f.x);
    expect(until(w, () => w.squad.order.every((m) => m.room === above.id), 150)).toBe(true);
    w.doctrine.moveTo(below.id, Math.min(f.x + 2, walkLimits(below)[1]));
    expect(until(w, () => w.squad.order.every((m) => m.room === below.id && onFoot(m) && Math.abs(m.y - below.y0) < 1e-6), 60)).toBe(true);
    expect(asked.some((d) => d.type === 'vertical' && d.feature.type === 'hole' && d.options.some((o) => o.label === 'Drop down'))).toBe(true);
    expect(landed).toHaveLength(w.squad.order.length);
    expect(new Set(landed).size).toBe(w.squad.order.length);
    for (const m of w.squad.order) expect(m.hp).toBe(hp0.get(m) - FLOORS.FALL);
    expect(w.squad.order.every((m) => m.alive && !m.down)).toBe(true);
    // Nobody over it from below: the room above offers nothing at the hole.
    expect(w.squad.features(below.id).some((q) => q.type === 'hole')).toBe(false);
    expect(w.interactables().filter((t) => t.kind === 'hole').map((t) => [t.room, t.label])).toEqual([[above.id, 'Drop down']]);
  });

  it('the deck goes from under the point man: down he goes, and the file after him', () => {
    const L = withFloor();
    const w = calm(L);
    const f = L.floors[0];
    const above = L.rooms[f.room];
    const below = L.rooms[f.below];
    w.doctrine.moveTo(above.id, f.x);
    expect(until(w, () => w.squad.order.every((m) => m.room === above.id) && Math.abs(w.squad.leader.x - f.x) < 0.6 && !w.squad.trav, 150)).toBe(true);
    w.doctrine.override = null; // (the order stood: he'd take the stairs straight back up to where it pointed)
    const lead = w.squad.leader;
    const landed = [];
    w.on('landed', ({ marine }) => landed.push({ marine, room: marine.room, y: marine.y }));
    expect(blowThrough(w, f)).toBe(true);
    expect(w.squad.trav?.kind).toBe('hole');
    expect(w.squad.ladder?.kind).toBe('hole');
    expect(w.squad.ladder.up).toBe(false);
    // The point man first, the rest along the trail after him - each lands in the room below.
    // (He may well be off again before the last man is down: a stairwell at his feet, say.)
    expect(until(w, () => landed.length >= w.squad.order.length, 40)).toBe(true);
    expect(landed[0].marine).toBe(lead);
    expect(new Set(landed.map((l) => l.marine)).size).toBe(w.squad.order.length);
    for (const l of landed) { expect(l.room).toBe(below.id); expect(l.y).toBeCloseTo(below.y0, 5); }
    expect(w.journal.entries.some((e) => /Deck gives way/.test(e.text))).toBe(true);
  });

  it('a crawler on the deck over it drops too - and one below can climb up through it', () => {
    const L = withFloor();
    const w = calm(L);
    const f = L.floors[0];
    const above = L.rooms[f.room];
    const below = L.rooms[f.below];
    const a = w.aliens[0];
    a.alive = true;
    a.hp = a.maxHp;
    a.state = 'hunt';
    a.surface = 'floor';
    a.room = above.id;
    a.x = f.x;
    a.y = above.y0;
    a.trav = null;
    a.steps = null;
    expect(w.holeFloor(f)).toBe(true);
    expect(a.trav?.kind).toBe('hole');
    expect(a.trav.toRoom).toBe(below.id);
    for (let i = 0; i < 180 && a.trav; i++) w.step(STEP);
    expect(a.trav).toBeNull();
    expect(a.room).toBe(below.id);
    expect(a.y).toBeCloseTo(below.y0, 5);
    // And the way back up, for a hunter: the route with the vents takes the hole.
    const p = L.portals[L.portals.length - 1];
    const route = w.nav.route({ room: below.id, x: f.x }, { room: above.id, x: f.x }, { vents: true, blocked: (pid) => L.portals[pid].kind !== 'hole' });
    expect(route?.steps.some((s) => s.type === 'portal' && s.portal === p.id)).toBe(true);
  });
});

describe('the render', () => {
  it('without the kit: the slabs are built again around the hole, and the torn plating hangs at its edges', () => {
    const L = withFloor();
    const f = L.floors[0];
    const view = new LevelView(L, null);
    view.build();
    const before = view.structure;
    expect(before).toBeTruthy();
    const w = calm(L);
    expect(w.holeFloor(f)).toBe(true);
    view.openFloor(f);
    expect(view.structure).not.toBe(before);
    expect(view.group.children).toContain(view.structure);
    expect(view.group.children).not.toContain(before);
    expect(view.holes.has(f.id)).toBe(true);
    const n = view.group.children.length;
    view.openFloor(f); // once
    expect(view.group.children.length).toBe(n);
    // A view built after the fact knows the hole too.
    const late = new LevelView(L, null);
    late.build();
    expect(late.holes.has(f.id)).toBe(true);
  });
});

describe('a mission', () => {
  it('60 s of autoplay with the panels in play: nothing comes apart', () => {
    const L = withFloor();
    const w = new World(L, { params: { autoplay: true, god: true } });
    let holes = 0;
    w.on('floor-hole', () => holes++);
    for (let i = 0; i < 60 * 60 && w.status === 'playing'; i++) w.step(STEP);
    for (const m of w.marines) { expect(Number.isFinite(m.x)).toBe(true); expect(Number.isFinite(m.y)).toBe(true); }
    for (const a of w.aliens) { expect(Number.isFinite(a.x)).toBe(true); expect(Number.isFinite(a.y)).toBe(true); }
    expect(L.portals.filter((p) => p.kind === 'hole')).toHaveLength(holes);
  });
});
