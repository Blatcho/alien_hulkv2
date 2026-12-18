// Squad abilities (sim/abilities.js): one active ability per archetype, on a cooldown, called by
// the player (keys 1-4) or by the man himself under the Abilities order.
import { beforeAll, describe, expect, it } from 'vitest';
import { ACTIVE, ARCH_ACTIVE, SUPPRESS } from '../src/core/config.js';
import { Rng } from '../src/core/rng.js';
import { walkLimits } from '../src/gen/layout.js';
import { generateLevel } from '../src/gen/level.js';
import { ARCHETYPES, makeCandidate } from '../src/meta/candidates.js';
import { initPhysics } from '../src/physics/physics.js';
import { abilityOf, active } from '../src/sim/abilities.js';
import { KNOBS, PRESETS, doctrineString, parseDoctrine } from '../src/sim/doctrine.js';
import { makeAlien } from '../src/sim/entities.js';
import { World } from '../src/sim/world.js';

const STEP = 1 / 60;
beforeAll(async () => { await initPhysics(); });
const run = (w, s) => { for (let i = 0; i < s * 60 && w.status === 'playing'; i++) w.step(STEP); };
const squadOf = (...archetypes) => archetypes.map((a, i) => makeCandidate(new Rng('abil', String(i)), { archetype: a, jitter: false }));
/** Nothing on the board, well inside the ship, the men's abilities on the player's call. */
function calm(archetypes, params = {}, opts = {}) {
  const w = new World(generateLevel(opts.seed ?? 'A1'), { params: { god: true, ...params }, squad: squadOf(...archetypes), doctrine: { ...parseDoctrine(null), abilities: opts.abilities ?? 'call' }, ...opts });
  for (const a of [...w.aliens, ...w.critters]) { a.alive = false; w.physics.removeHitbox(a); }
  w.reserve = 0;
  w.shipEvents.list.length = 0;
  run(w, 45);
  return w;
}
/** A hostile dropped `dx` metres from the man, awake and hunting. */
function spawn(w, m, dx, type = 'drone', state = 'hunt') {
  const [wl, wr] = walkLimits(w.level.rooms[m.room]);
  const a = w.addAlien(makeAlien(w.rng, Math.min(wr, Math.max(wl, m.x + dx)), w.level.rooms[m.room].y0, m.room, state, { type }));
  a.wakeT = 0;
  return a;
}
const byRole = (w, role) => w.marines.find((m) => m.role === role);
const call = (w, m) => { w.useAbility(w.marines.indexOf(m)); w.step(STEP); };

describe('squad abilities: the roster', () => {
  it('every archetype carries one, each with a label and a cooldown', () => {
    for (const key of Object.keys(ARCHETYPES)) {
      const ab = ARCH_ACTIVE[key];
      expect(ab, key).toBeTruthy();
      expect(ACTIVE[ab].label).toBeTruthy();
      expect(ACTIVE[ab].cool).toBeGreaterThan(0);
    }
    expect(new Set(Object.values(ARCH_ACTIVE)).size).toBe(Object.keys(ARCHETYPES).length);
  });

  it('the men deploy with their abilities ready; the default squad has the four weapon roles', () => {
    const w = calm(['veteran', 'heavy', 'medic', 'scout']);
    expect(w.marines.map((m) => m.ability.key)).toEqual(['rally', 'suppress', 'triage', 'recon']);
    expect(w.marines.every((m) => m.ability.coolT === 0 && m.ability.activeT === 0)).toBe(true);
    const d = new World(generateLevel('A1'), {});
    expect(d.marines.map((m) => abilityOf(m))).toEqual(['rally', 'suppress', 'breach', 'called']);
  });

  it('a call starts the cooldown, is refused while it runs, and the squad hears about it', () => {
    const w = calm(['veteran', 'heavy', 'medic', 'scout']);
    const vet = byRole(w, 'veteran');
    const used = [];
    const refused = [];
    w.on('ability', (e) => used.push(e));
    w.on('ability-refused', (e) => refused.push(e.why));
    call(w, vet);
    expect(used).toHaveLength(1);
    expect(used[0]).toMatchObject({ marine: vet, key: 'rally', auto: false });
    expect(vet.ability.coolT).toBeCloseTo(ACTIVE.rally.cool, 0);
    expect(active(vet, 'rally')).toBe(true);
    expect(w.rallyT).toBeGreaterThan(0);
    call(w, vet);
    expect(refused).toEqual(['busy']);
    run(w, ACTIVE.rally.dur + 0.5);
    expect(active(vet, 'rally')).toBe(false);
    call(w, vet);
    expect(refused).toEqual(['busy', 'cooldown']);
    expect(w.journal.entries.some((e) => /Rally/.test(e.text))).toBe(true);
    expect(w.stats.abilities).toBe(1);
    // Nobody in that slot.
    w.useAbility(7);
    w.step(STEP);
    expect(refused.at(-1)).toBe('none');
  });

  it('the Abilities order rides at the end of the briefing string; old strings default to "auto"', () => {
    expect(Object.keys(KNOBS).at(-1)).toBe('abilities');
    expect(parseDoctrine('direct.normal.steady.way.critical.on.save').abilities).toBe('auto');
    const d = parseDoctrine('direct.normal.steady.way.critical.on.save.call');
    expect(d.abilities).toBe('call');
    expect(doctrineString(d).endsWith('.save.call')).toBe(true);
    for (const p of Object.values(PRESETS)) expect(p.doctrine.abilities).toBe('auto');
  });
});

describe('squad abilities: what each one does', () => {
  it('Rally: panic and a breakdown near the veteran end, morale lifts, aim steadies', () => {
    const w = calm(['veteran', 'rookie', 'medic', 'scout']);
    const vet = byRole(w, 'veteran');
    const rk = byRole(w, 'rookie');
    rk.panicT = 2;
    rk.breakdown = { mode: 'freeze', t: 0, calm: 0, phase: null, ran: 0 };
    const morale = w.morale.value;
    let over = null;
    w.on('breakdown-over', (e) => { over = e; });
    const used = [];
    w.on('ability', (e) => used.push(e));
    call(w, vet);
    expect(rk.panicT).toBe(0);
    expect(rk.breakdown).toBe(null);
    expect(over).toMatchObject({ marine: rk, mode: 'freeze' });
    expect(w.morale.value).toBeGreaterThan(morale);
    expect(used[0].steadied).toBe(2);
  });

  it('Suppressing fire: the heavy fires faster with no let-up, and every hit pins its target outright', () => {
    const w = calm(['veteran', 'heavy', 'medic', 'scout']);
    const hv = byRole(w, 'heavy');
    const a = spawn(w, hv, hv.facing * 6, 'brute');
    a.hp = 9999;
    w.step(STEP);
    const count = (secs) => { const n0 = hv.shots; run(w, secs); return hv.shots - n0; };
    const plain = count(3);
    hv.mag = hv.weapon.mag; hv.reserve = 999;
    call(w, hv);
    expect(active(hv, 'suppress')).toBe(true);
    hv.mag = hv.weapon.mag;
    const fast = count(3);
    expect(fast).toBeGreaterThan(plain * 1.25);
    expect(a.suppressT).toBeCloseTo(SUPPRESS.MAX, 0);
  });

  it('Breach: the shut door the squad stands at comes off its rails and whatever waits behind it is thrown', () => {
    const w = calm(['veteran', 'breacher', 'medic', 'scout']);
    const br = byRole(w, 'breacher');
    const room = w.level.rooms[br.room];
    const door = w.level.portals.find((p) => p.kind === 'door' && (p.a === br.room || p.b === br.room) && !p.outer && !p.airlock);
    expect(door).toBeTruthy();
    w.setDoor(door, false);
    br.x = Math.min(Math.max(door.x - br.facing * 2, walkLimits(room)[0]), walkLimits(room)[1]);
    const far = door.a === br.room ? door.b : door.a;
    const a = w.addAlien(makeAlien(w.rng, door.x + (w.level.rooms[far].x0 > room.x0 ? 2 : -2), w.level.rooms[far].y0, far, 'hunt', { type: 'drone' }));
    a.wakeT = 0;
    const used = [];
    w.on('ability', (e) => used.push(e));
    call(w, br);
    expect(used).toHaveLength(1);
    expect(door.destroyed).toBe(true);
    expect(door.open).toBe(true);
    expect(used[0].door).toBe(door.id);
    expect(used[0].hit).toBe(1);
    expect(a.staggerT).toBeGreaterThan(0.5);
    expect(a.hp).toBeLessThan(a.maxHp);
  });

  it('Breach with no door: a charge under their feet - or nothing to breach, refused', () => {
    const w = calm(['veteran', 'breacher', 'medic', 'scout']);
    const br = byRole(w, 'breacher');
    for (const p of w.level.portals) if (p.kind === 'door' && !p.outer && !p.airlock) p.open = true;
    const refused = [];
    w.on('ability-refused', (e) => refused.push(e.why));
    call(w, br);
    expect(refused).toEqual(['noop']);
    expect(br.ability.coolT).toBe(0);
    const a = spawn(w, br, br.facing * 2.5);
    const b = spawn(w, br, -br.facing * 2.5);
    call(w, br);
    expect(br.ability.coolT).toBeGreaterThan(0);
    expect(a.staggerT).toBeGreaterThan(0.5);
    expect(b.staggerT).toBeGreaterThan(0.5);
  });

  it('Called shot: the next round goes where the marksman means it, for three times the damage', () => {
    const w = calm(['veteran', 'heavy', 'medic', 'marksman']);
    const mk = byRole(w, 'marksman');
    const a = spawn(w, mk, mk.facing * 8, 'brute');
    a.hp = 9999;
    const hits = [];
    w.on('hit', ({ entity, dmg, source }) => { if (entity === a && source === mk) hits.push(dmg); });
    let called = null;
    w.on('called-shot', (e) => { called = e; });
    run(w, 4);
    const plainMax = Math.max(...hits);
    hits.length = 0;
    call(w, mk);
    expect(mk.ability.shots).toBe(1);
    run(w, 4);
    expect(called).toMatchObject({ marine: mk, alien: a });
    expect(Math.max(...hits)).toBeGreaterThan(plainMax * 1.8);
    expect(mk.ability.shots).toBe(0);
    expect(active(mk, 'called')).toBe(false); // spent: straight onto the cooldown
    expect(mk.ability.coolT).toBeGreaterThan(0);
  });

  it('Recon pulse: everything within forty metres shows on the tracker for a while; a stalker comes out', () => {
    const w = calm(['veteran', 'heavy', 'medic', 'scout']);
    const sc = byRole(w, 'scout');
    const near = spawn(w, sc, sc.facing * 5, 'drone', 'dormant');
    const other = w.level.rooms.find((r) => r.id !== sc.room && Math.hypot(r.x0 - sc.x, r.y0 - sc.y) < 30);
    const far = w.addAlien(makeAlien(w.rng, (other.x0 + other.x1) / 2, other.y0, other.id, 'hunt', { type: 'drone' }));
    far.stalk = { t: 0 };
    const used = [];
    w.on('ability', (e) => used.push(e));
    call(w, sc);
    expect(used[0].found).toBe(2);
    expect(near.markedT).toBeCloseTo(ACTIVE.recon.dur, 0);
    expect(far.markedT).toBeCloseTo(ACTIVE.recon.dur, 0);
    expect(far.stalk).toBe(null);
    expect(w.recon.r).toBe(ACTIVE.recon.r);
    expect(Math.abs(w.recon.x - sc.x)).toBeLessThan(1);
    run(w, ACTIVE.recon.dur + 1);
    expect(near.markedT).toBe(0);
  });

  it('Overload: hostiles around the tech lock up, a sleeper wakes, a crawler drops off the deckhead', () => {
    const w = calm(['veteran', 'heavy', 'tech', 'scout']);
    const tc = byRole(w, 'tech');
    const a = spawn(w, tc, tc.facing * 3);
    const s = spawn(w, tc, -tc.facing * 3, 'drone', 'dormant');
    const c = spawn(w, tc, tc.facing * 5, 'crawler');
    c.surface = 'ceiling'; c.y = w.level.rooms[tc.room].y1 - 0.5;
    const used = [];
    w.on('ability', (e) => used.push(e));
    call(w, tc);
    expect(used[0].hit).toBe(3);
    expect(a.staggerT).toBeGreaterThan(ACTIVE.overload.dur - 0.1);
    expect(a.stunT).toBeGreaterThan(ACTIVE.overload.dur - 0.1);
    expect(s.state).not.toBe('dormant');
    expect(c.state).toBe('drop');
    run(w, 1);
    expect(a.staggerT).toBeGreaterThan(ACTIVE.overload.dur - 1.2); // (a round coming in doesn't shake it off)
    expect(c.surface).toBe('floor');
  });

  it('Triage: everyone close to the medic is patched, and a man down is back on his feet without a stim', () => {
    const w = calm(['veteran', 'heavy', 'medic', 'scout']);
    const md = byRole(w, 'medic');
    const [vet, hv, , sc] = w.marines;
    for (const o of [vet, hv, sc]) { o.room = md.room; o.x = md.x + (o === hv ? 2 : o === sc ? -2 : 1); }
    vet.hp = 20; hv.hp = 30;
    w.medkit.dressings = 0; // (no dressing getting in first)
    w.stims = 0; // (nor a stim)
    w.downMarine(sc);
    expect(sc.down).toBe(true);
    const stims = w.stims;
    const used = [];
    w.on('ability', (e) => used.push(e));
    call(w, md);
    expect(used[0]).toMatchObject({ healed: 2, revived: 1 });
    expect(vet.hp).toBe(20 + ACTIVE.triage.hp);
    expect(hv.hp).toBe(30 + ACTIVE.triage.hp);
    expect(sc.down).toBe(false);
    expect(w.stims).toBe(stims);
    // Nobody hurt: nothing to do, no cooldown spent.
    const w2 = calm(['veteran', 'heavy', 'medic', 'scout']);
    const refused = [];
    w2.on('ability-refused', (e) => refused.push(e.why));
    call(w2, byRole(w2, 'medic'));
    expect(refused).toEqual(['noop']);
  });

  it("Beginner's luck: for a while no blow takes the rookie under 1 hp", () => {
    const w = calm(['veteran', 'heavy', 'medic', 'rookie'], { god: false });
    const rk = byRole(w, 'rookie');
    rk.escapes = 0;
    call(w, rk);
    expect(active(rk, 'luck')).toBe(true);
    const a = spawn(w, rk, rk.facing * 2);
    rk.hp = 5;
    w.damage(rk, 50, a, { x: rk.x, y: rk.y + 1, dx: 1, dy: 0 });
    expect(rk.hp).toBe(1);
    expect(rk.down).toBeFalsy();
    run(w, ACTIVE.luck.dur + 0.5);
    rk.hp = 5;
    w.damage(rk, 50, a, { x: rk.x, y: rk.y + 1, dx: 1, dy: 0 });
    expect(rk.down).toBeTruthy();
  });

  it('Riposte: a claw at the duelist is turned and answered with his blade', () => {
    const w = calm(['veteran', 'heavy', 'medic', 'duelist'], { god: false });
    const du = byRole(w, 'duelist');
    const a = spawn(w, du, du.facing * 1.2);
    a.hp = 9999;
    du.hp = du.maxHp;
    call(w, du);
    expect(active(du, 'riposte')).toBe(true);
    let riposte = null;
    w.on('riposte', (e) => { riposte = e; });
    w.alienStrike(a, du);
    expect(du.hp).toBe(du.maxHp);
    expect(riposte).toMatchObject({ marine: du, alien: a });
    expect(a.hp).toBeLessThan(9999 - ACTIVE.riposte.counter * 20 * 0.9);
    expect(a.staggerT).toBeGreaterThan(0.5);
  });

  it('Ground pound: everything around the brawler is hurt, staggered and thrown back', () => {
    const w = calm(['veteran', 'heavy', 'medic', 'brawler']);
    const bw = byRole(w, 'brawler');
    const [wl, wr] = walkLimits(w.level.rooms[bw.room]);
    bw.x = (wl + wr) / 2; // (room to throw them both ways)
    const a = spawn(w, bw, bw.facing * 2);
    const b = spawn(w, bw, -bw.facing * 2);
    a.hp = b.hp = 9999;
    const ax = a.x; const bx = b.x;
    const used = [];
    w.on('ability', (e) => used.push(e));
    call(w, bw);
    expect(used[0].hit).toBe(2);
    expect(a.hp).toBeLessThan(9999);
    expect(b.hp).toBeLessThan(9999);
    expect(a.staggerT).toBeGreaterThan(1);
    expect(Math.abs(a.x - bw.x)).toBeGreaterThan(Math.abs(ax - bw.x) + 1);
    expect(Math.abs(b.x - bw.x)).toBeGreaterThan(Math.abs(bx - bw.x) + 1);
  });

  it("Sustained fire: the gunner's mag doesn't drop while the pack lasts, the gun runs faster, and spins at once", () => {
    const w = calm(['veteran', 'heavy', 'medic', 'gunner']);
    const gn = byRole(w, 'gunner');
    const a = spawn(w, gn, gn.facing * 7, 'brute');
    a.hp = 99999;
    run(w, 4);
    const count = (secs) => { const n0 = gn.shots; run(w, secs); return gn.shots - n0; };
    gn.mag = gn.weapon.mag; gn.reserve = 500;
    const plain = count(3);
    gn.mag = gn.weapon.mag; gn.reserve = 500;
    gn.spin = 0;
    call(w, gn);
    expect(gn.spin).toBe(1);
    const fast = count(3);
    expect(gn.mag).toBe(gn.weapon.mag);
    expect(gn.reserve).toBe(500 - fast);
    expect(fast).toBeGreaterThan(plain * 1.2);
  });
});

describe('squad abilities: the Abilities order', () => {
  it('under "auto" the medic spends Triage on a man down beside him; under "call" he waits for you', () => {
    for (const abilities of ['auto', 'call']) {
      const w = calm(['veteran', 'heavy', 'medic', 'scout'], {}, { abilities });
      const md = byRole(w, 'medic');
      const sc = byRole(w, 'scout');
      sc.room = md.room; sc.x = md.x + 1.5;
      w.downMarine(sc);
      w.squad.action = null;
      let auto = null;
      w.on('ability', (e) => { auto = e; });
      run(w, 1.5);
      if (abilities === 'auto') expect(auto).toMatchObject({ marine: md, key: 'triage', auto: true });
      else expect(auto).toBe(null);
    }
  });

  it('under "auto" the brawler pounds when two of them close in; the order can be changed mid-mission', () => {
    const w = calm(['veteran', 'heavy', 'medic', 'brawler'], {}, { abilities: 'call' });
    const bw = byRole(w, 'brawler');
    let auto = null;
    w.on('ability', (e) => { auto = e; });
    const a = spawn(w, bw, bw.facing * 2.5);
    const b = spawn(w, bw, -bw.facing * 2.5);
    a.hp = b.hp = 9999;
    run(w, 1.5);
    expect(auto).toBe(null);
    w.setOrder('abilities', 'auto');
    run(w, 1.5);
    expect(auto).toMatchObject({ marine: bw, key: 'pound', auto: true });
  });
});
