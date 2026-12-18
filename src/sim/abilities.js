// Squad abilities: one active ability per archetype (config ACTIVE, ARCH_ACTIVE), each on its own
// cooldown. The player calls one from the chip on the man's card (keys 1-4; in lead mode his own
// with B / the right stick's click), or under the Abilities order (doctrine 'auto') the men spend
// them themselves when the moment fits (wants). Each is either an instant (breach, recon,
// overload, triage, pound: done here and now) or a timed one on the man (m.ability.activeT) that
// combat.js and world.js read through active().
import { ACTIVE, ARCH_ACTIVE, MELEE, SUPPRESS } from '../core/config.js';
import { walkLimits } from '../gen/layout.js';
import { bodyPoint } from '../vis/sight.js';
import { startDrop, wake } from './alien.js';
import { meleeOf } from './melee.js';
import { practice } from './stats.js';

/** The ability his archetype carries (null for a man without one). */
export const abilityOf = (m) => ARCH_ACTIVE[m?.role] ?? null;
/** Is that timed ability running on him right now? */
export const active = (m, key) => !!m?.ability && m.ability.key === key && m.ability.activeT > 0;

const dist = (p, q, dy = 0) => Math.hypot(q.x - p.x, q.y + dy - p.y);

export class Abilities {
  constructor(world) {
    this.world = world;
    this.thinkT = 0;
    for (const m of world.marines) {
      const key = abilityOf(m);
      m.ability = key ? { key, coolT: 0, activeT: 0, uses: 0, shots: 0 } : null;
    }
  }

  /** Why he can't right now (null: he can). */
  refusal(m) {
    if (!m?.ability) return 'none';
    if (!m.alive || m.down) return 'down';
    if (m.ability.activeT > 0) return 'busy';
    if (m.ability.coolT > 0) return 'cooldown';
    if (m.breakdown && m.breakdown.mode !== 'berserk') return 'broken';
    if (m.mode !== 'walk' && m.mode !== 'crouch') return 'climbing';
    return null;
  }

  /** The player's call (world.useAbility -> apply) or the man's own (auto): fire it. */
  use(m, auto = false) {
    const w = this.world;
    const why = this.refusal(m);
    if (why) { if (!auto) w.emit('ability-refused', { marine: m, why }); return false; }
    const key = m.ability.key;
    const A = ACTIVE[key];
    const r = this[key](m, A, auto);
    if (r === false) { if (!auto) w.emit('ability-refused', { marine: m, why: 'noop', key }); return false; }
    m.ability.coolT = A.cool;
    m.ability.activeT = A.dur ?? 0;
    m.ability.uses++;
    m.signalT = Math.max(m.signalT ?? 0, 0.5);
    w.stats.abilities = (w.stats.abilities ?? 0) + 1;
    w.emit('ability', { marine: m, key, auto, ...r });
    w.barks.say(m, `ab_${key}`, 1, r);
    return true;
  }

  /** Each step: the clocks; and under 'auto', now and then, whether anyone's moment has come. */
  update(dt) {
    const w = this.world;
    if (w.rallyT > 0) w.rallyT = Math.max(0, w.rallyT - dt);
    for (const a of w.aliens) {
      if (a.markedT > 0) a.markedT = Math.max(0, a.markedT - dt);
      // Stunned (Overload, a pound, a breach): held staggered for the whole stun, whatever else hits it.
      if (a.stunT > 0) { a.stunT = Math.max(0, a.stunT - dt); a.staggerT = Math.max(a.staggerT ?? 0, a.stunT); }
    }
    for (const m of w.marines) {
      const k = m.ability;
      if (!k) continue;
      if (k.coolT > 0) k.coolT = Math.max(0, k.coolT - dt);
      if (k.activeT > 0) {
        k.activeT = Math.max(0, k.activeT - dt);
        if (k.activeT === 0) w.emit('ability-over', { marine: m, key: k.key });
      }
    }
    this.thinkT -= dt;
    if (this.thinkT > 0) return;
    this.thinkT = ACTIVE.THINK;
    if (w.doctrine?.cfg.abilities !== 'auto') return;
    for (const m of w.squad.order) {
      if (m.controlled) continue; // the player's own man (lead mode): his call
      if (this.refusal(m)) continue;
      if (this.wants(m)) this.use(m, true);
    }
  }

  // ------------------------------------------------------------------ helpers

  /** Awake hostiles within r of a point (not in the ducts; `dormant` counts the sleepers too). */
  foesNear(x, y, r, { dormant = false, room = null } = {}) {
    return this.world.aliens.filter((a) => {
      if (!a.alive || a.state === 'vent' || (!dormant && a.state === 'dormant')) return false;
      if (room !== null && a.room !== room) return false;
      const c = bodyPoint(a, 0.5);
      return Math.hypot(c.x - x, c.y - y) <= r;
    });
  }

  /** Hostiles he can see, awake, inside his weapon's range. */
  inSight(m) {
    return this.world.aliens.filter((a) => a.alive && a.visible && a.state !== 'dormant' && a.state !== 'vent' && dist(m, a) <= (m.weapon?.range ?? 20)).length;
  }

  /** A blast's blow: damage and stagger (world.damage: a crawler comes down), and a shove along dir. */
  blast(a, dmg, stagger, by, dir, push = 0) {
    const w = this.world;
    const c = bodyPoint(a, 0.5);
    w.damage(a, dmg, by, { x: c.x, y: c.y, dx: dir, dy: 0, stagger });
    if (!a.alive) return;
    const heavy = a.type === 'brute' || a.type === 'brood' || a.guard || a.royal;
    this.stun(a, stagger * (a.staggerMul ?? 1));
    if (push && a.surface === 'floor' && !a.trav) {
      const [wl, wr] = walkLimits(w.level.rooms[a.room]);
      a.x = Math.min(wr, Math.max(wl, a.x + dir * push * (heavy ? 0.4 : 1)));
    }
    if (a.state === 'attack') a.state = 'hunt';
    a.attackT = 0;
    a.repathT = 0;
  }

  /** Held staggered for `secs` (update re-asserts it each step: a round coming in doesn't shake it off). */
  stun(a, secs) {
    a.stunT = Math.max(a.stunT ?? 0, secs);
    a.staggerT = Math.max(a.staggerT ?? 0, secs);
  }

  /** The shut door nearest him, within reach: the squad's own door job first. */
  doorNear(m, r) {
    const w = this.world;
    const job = w.squad.action?.type === 'door' ? w.squad.action.portal : null;
    if (job && job.kind === 'door' && !job.open && !job.destroyed && !job.outer && !job.airlock) return job;
    let best = null;
    for (const p of w.level.portals) {
      if (p.kind !== 'door' || p.open || p.destroyed || p.outer || p.airlock) continue;
      if (p.a !== m.room && p.b !== m.room) continue;
      const d = Math.abs(p.x - m.x);
      if (d <= r && (!best || d < Math.abs(best.x - m.x))) best = p;
    }
    return best;
  }

  // ------------------------------------------------------------------ the abilities
  // Each returns false (nothing to do: refused, no cooldown spent) or what it did (into the event
  // and the bark's {vars}).

  /** Veteran: a word that steadies the men around him. */
  rally(m, A) {
    const w = this.world;
    let steadied = 0;
    for (const o of w.marines) {
      if (!o.alive || dist(o, m) > A.r) continue;
      if (o.panicT > 0) { o.panicT = 0; steadied++; }
      if (o.breakdown && o.breakdown.mode !== 'berserk') {
        const mode = o.breakdown.mode;
        o.breakdown = null;
        w.emit('breakdown-over', { marine: o, mode });
        steadied++;
      }
    }
    w.morale.add(A.morale);
    w.rallyT = A.dur; // combat.js: steadier aim, quicker to acquire
    return { steadied };
  }

  /** Heavy: he leans on the trigger (combat.js: RATE x, no pauses; world.damage: every hit pins). */
  suppress(m) {
    if (m.weapon?.melee) return false;
    return {};
  }

  /**
   * Breacher: a charge on the door - or, with none, under their feet. On his own judgement only the
   * door the squad is opening right now (wants: autoDoor), never a welded or locked one the squad
   * meant to cut or leave; on the player's call, whichever shut door is nearest him.
   */
  breach(m, A, auto = false) {
    const w = this.world;
    const door = auto ? this.autoDoor ?? null : this.doorNear(m, A.door);
    const cx = door ? door.x : m.x;
    const cy = door ? w.level.rooms[door.a].y0 + 1 : m.y + 1;
    const foes = this.foesNear(cx, cy, A.r, { dormant: true });
    if (!door && !foes.length) return false;
    const dir = door ? Math.sign(door.x - m.x) || m.facing : m.facing;
    if (door) w.destroyDoor(door, m, { x: door.x, y: cy, dx: dir });
    for (const a of foes) this.blast(a, A.dmg, A.stagger, m, Math.sign(a.x - cx) || dir, 1.2);
    w.noise(cx, cy, 14);
    practice(m, 'str', 1);
    return { x: cx, y: cy, r: A.r, door: door ? door.id : null, hit: foes.length };
  }

  /** Marksman: the next one counts (combat.js fire: no spread, DMG x). */
  called(m) {
    if (m.weapon?.melee) return false;
    m.ability.shots = 1;
    return {};
  }

  /** Scout: a tracker pulse - everything within R shows for a while; a stalker's cover is blown. */
  recon(m, A) {
    const w = this.world;
    let found = 0;
    for (const a of w.aliens) {
      if (!a.alive || a.state === 'vent' || dist(a, m) > A.r) continue;
      a.markedT = A.dur;
      if (a.stalk) { a.stalk = null; a.repathT = 0; }
      found++;
    }
    w.recon = { x: m.x, y: m.y, r: A.r, t: w.time }; // (the tracker draws the ring)
    practice(m, 'per', 1);
    return { found, x: m.x, y: m.y, r: A.r };
  }

  /** Tech: his suit's battery dumped into the deck - everything near him locks up for a moment. */
  overload(m, A) {
    const w = this.world;
    const x = m.x;
    const y = m.y + 1;
    const foes = this.foesNear(x, y, A.r, { dormant: true }).filter((a) => a.room === m.room || w.physics.los(x, y + 0.2, bodyPoint(a, 0.5).x, bodyPoint(a, 0.5).y));
    if (!foes.length) return false;
    for (const a of foes) {
      if (a.state === 'dormant') wake(w, a, 'shot');
      this.stun(a, A.dur * (a.guard || a.royal ? 0.4 : 1));
      if (!a.guard) a.suppressT = SUPPRESS.MAX;
      if (a.state === 'attack') { a.state = 'hunt'; a.attackT = 0; }
      if (a.surface !== 'floor' && a.state === 'hunt') startDrop(w, a);
      if (a.state === 'scream' && a.scream) { a.state = 'hunt'; a.scream = null; a.screamT = 4; w.emit('scream-cut', { alien: a }); }
      a.repathT = 0;
    }
    w.noise(x, y, 8);
    practice(m, 'int', 1.5);
    return { x, y, r: A.r, hit: foes.length };
  }

  /** Medic: everyone close patched at once, and a man down close by back on his feet. */
  triage(m, A) {
    const w = this.world;
    const healed = w.marines.filter((o) => o.alive && !o.down && o.hp < o.maxHp && dist(o, m) <= A.r);
    const downed = w.marines.filter((o) => o.alive && o.down && !o.dragged && dist(o, m) <= A.r);
    if (!healed.length && !downed.length) return false;
    for (const o of healed) o.hp = Math.min(o.maxHp, o.hp + A.hp);
    for (const o of downed) w.revive(o, m, false);
    practice(m, 'int', 2);
    return { healed: healed.length, revived: downed.length };
  }

  /** Rookie: for a while nothing can quite finish him, and his rounds find the soft spots (world.damage, combat.js). */
  luck() { return {}; }

  /** Duelist: blade up - a claw that comes at him is turned and answered (world.alienStrike -> riposteHit). */
  riposte(m) {
    if (!meleeOf(m)) return false;
    return {};
  }

  /** The riposte landing: its swing is wasted on his blade, and it takes the counter. */
  riposteHit(a, m) {
    const w = this.world;
    const A = ACTIVE.riposte;
    const M = meleeOf(m);
    const [lo, hi] = M?.damage ?? A.damage;
    const dmg = w.melee.float(lo, hi) * A.counter * (1 + MELEE.STR * ((m.stats?.str ?? 5) - 5));
    const c = bodyPoint(a, 0.5);
    const dir = Math.sign(c.x - m.x) || m.facing;
    m.facing = dir;
    m.strikeAnim = M?.clip ?? 'slash';
    m.strikeT = Math.max(m.strikeT ?? 0, M?.anim ?? 0.4);
    m.burst = 0;
    w.damage(a, dmg, m, { x: c.x, y: c.y, dx: dir, dy: 0, stagger: 0.9 });
    w.emit('melee-hit', { marine: m, alien: a, weapon: m.loadout?.melee ?? 'sword', x: c.x, y: c.y, dir });
    w.emit('riposte', { marine: m, alien: a, x: c.x, y: c.y, dir });
    practice(m, 'spd', 1);
    if (!a.alive) return;
    if (a.state === 'attack') a.state = 'hunt';
    a.attackT = 0;
    a.repathT = 0;
    w.barks.say(m, 'ab_riposte_hit', 0.7);
  }

  /** Brawler: both fists into the deck - everything near him is thrown back. */
  pound(m, A) {
    const w = this.world;
    const foes = this.foesNear(m.x, m.y + 1, A.r, { dormant: true, room: m.room });
    if (!foes.length) return false;
    const str = 1 + MELEE.STR * ((m.stats?.str ?? 5) - 5);
    for (const a of foes) this.blast(a, w.rng.int(A.dmg[0], A.dmg[1]) * str, A.stagger, m, Math.sign(a.x - m.x) || m.facing, A.push);
    m.strikeAnim = 'punch';
    m.strikeT = Math.max(m.strikeT ?? 0, 0.47);
    w.noise(m.x, m.y, 12);
    practice(m, 'str', 1.5);
    return { x: m.x, y: m.y, r: A.r, hit: foes.length };
  }

  /** Gunner: belt-fed from the pack for a while (combat.js: RATE x, the mag doesn't drop, no spin-up). */
  sustained(m) {
    const W = m.weapon;
    if (!W || W.melee) return false;
    if (m.reloadT > 0) { // (a change of mags under way: he slaps it home)
      m.reloadT = 0;
      const take = Math.min(W.mag - m.mag, m.reserve);
      m.mag += take;
      m.reserve -= take;
    }
    m.spin = 1;
    return {};
  }

  // ------------------------------------------------------------------ the man's own judgement

  /** Under the Abilities order: is this the moment for his? */
  wants(m) {
    const w = this.world;
    const A = ACTIVE[m.ability.key];
    const near = (r) => this.foesNear(m.x, m.y + 1, r, { room: m.room }).length;
    const horde = w.director.horde?.phase === 'on';
    switch (m.ability.key) {
      case 'rally': {
        const lvl = w.morale.level.name;
        if (lvl === 'breaking' || (lvl === 'shaken' && w.squad.engaged)) return true;
        return w.marines.some((o) => o !== m && o.alive && dist(o, m) <= A.r && (o.panicT > 0 || (o.breakdown && o.breakdown.mode !== 'berserk')));
      }
      case 'suppress': return !!m.target && m.target.kind === 'alien' && m.mag > 0 && (horde || this.inSight(m) >= A.foes);
      case 'breach': {
        // The door the squad is opening, with something awake waiting in the room beyond it...
        const job = w.squad.action?.type === 'door' ? w.squad.action.portal : null;
        this.autoDoor = null;
        if (job && job.kind === 'door' && !job.open && !job.destroyed && !job.outer && !job.airlock && Math.abs(job.x - m.x) <= A.door && (job.a === m.room || job.b === m.room)) {
          const far = job.a === m.room ? job.b : job.a;
          if (this.foesNear(job.x, w.level.rooms[job.a].y0 + 1, A.r).some((a) => a.room === far)) { this.autoDoor = job; return true; }
        }
        // ... or enough of them on top of him.
        return near(A.r) >= A.foes;
      }
      case 'called': { const t = m.target; return !!t && t.kind === 'alien' && m.mag > 0 && (t.hp >= A.big || t.guard || t.royal); }
      case 'recon': {
        if (w.director.horde?.phase === 'warn') return true;
        const unseen = this.foesNear(m.x, m.y, A.r).filter((a) => !a.visible);
        return unseen.some((a) => a.stalk) || (!w.squad.engaged && unseen.length >= 2);
      }
      case 'overload': return near(A.r) >= A.foes || near(A.close) >= 1;
      case 'triage': {
        const reviving = w.squad.action?.type === 'revive' ? w.squad.action.target : null;
        if (w.marines.some((o) => o.alive && o.down && !o.dragged && o !== reviving && dist(o, m) <= A.r)) return true;
        return w.marines.filter((o) => o.alive && !o.down && o.hp < o.maxHp * A.hurt && dist(o, m) <= A.r).length >= A.foes;
      }
      case 'luck': return m.hp < m.maxHp * A.hp && near(6) >= 1;
      case 'riposte': return w.aliens.some((a) => a.alive && a.state === 'attack' && dist(a, m) <= A.close);
      case 'pound': return near(A.r) >= A.foes || near(A.close) >= 1;
      case 'sustained': return !!m.target && m.target.kind === 'alien' && !m.weapon.melee && (horde || this.inSight(m) >= A.foes) && m.mag <= m.weapon.mag * A.mag;
      default: return false;
    }
  }
}
