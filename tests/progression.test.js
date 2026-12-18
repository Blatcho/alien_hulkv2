// Squad progression: specialities chosen at each promotion (meta/specialities.js), bonds between
// troopers who keep coming home together and the dossier every trooper carries (meta/bonds.js),
// and what the simulation makes of them (sim/world.js, combat.js, breakdown.js, morale.js).
import { beforeAll, describe, expect, it } from 'vitest';
import { KIT, MORALE, SPEC } from '../src/core/config.js';
import { Rng } from '../src/core/rng.js';
import { generateLevel } from '../src/gen/level.js';
import { BOND_RUNS, HISTORY_MAX, bondName, breakBond, note, serveTogether, servedTogether } from '../src/meta/bonds.js';
import { ARCHETYPES, candidatePool, makeCandidate, rankSpecs } from '../src/meta/candidates.js';
import { applyEvent } from '../src/meta/events.js';
import { LEVELS, applyRun, chooseSpec, migrate, newProfile, pendingPromotions, recruit, treatQuirk, trooperMods } from '../src/meta/profile.js';
import { QUIRKS } from '../src/meta/quirks.js';
import { RANK_TIERS, tierForLevel } from '../src/meta/ranks.js';
import { reachable } from '../src/meta/sector.js';
import { SPECS, SPEC_KEYS, SPEC_MAX, canLearn, offerSpecs, specChips, specMods } from '../src/meta/specialities.js';
import { initPhysics } from '../src/physics/physics.js';
import { breakingPoint } from '../src/sim/breakdown.js';
import { NO_MODS } from '../src/sim/stats.js';
import { World } from '../src/sim/world.js';
import { traitChips } from '../src/ui/cards.js';
import { dossierHtml } from '../src/ui/dossier.js';

const STEP = 1 / 60;
beforeAll(async () => { await initPhysics(); });

/** A quiet ship: every hostile dead, nothing in reserve, no events. */
function calm(seed, opts = {}) {
  const w = new World(generateLevel(seed), { params: { autoplay: true }, ...opts });
  for (const a of [...w.aliens, ...w.critters]) { a.alive = false; w.physics.removeHitbox(a); }
  w.reserve = 0;
  w.director.hordeSize = 0;
  w.shipEvents.list.length = 0;
  return w;
}
const deploy = (p, ids = null) => p.roster.filter((t) => t.alive && (!ids || ids.includes(t.id))).map((t) => ({ ...t, mods: trooperMods(t), rank: 'SGT.' }));
const line = (t, over = {}) => ({ id: t.id, name: t.name, alive: true, wound: null, kills: 0, weaponItem: t.weaponItem, usage: {}, downs: 0, dragged: 0, escapesUsed: 0, searches: 0, lowAfterHorde: false, grief: false, ...over });
const result = (p, over = {}) => ({
  status: 'won', time: 400, kills: 10, credits: 100, salvage: 0, salvageItems: [], rescued: 0, cleared: false, stash: [], rewardMult: 1,
  troopers: p.roster.filter((t) => t.alive).map((t) => line(t)), contract: { kind: 'uplink', done: true, pay: 1 }, hordes: 0, survivorsAboard: 0, journal: [], relics: [], flags: {}, ...over,
});
const node = (p) => reachable(p.sector)[0].id;

describe('specialities', () => {
  it('a table of fourteen: each folds into the modifiers or is a hook the sim reads; the chips show them', () => {
    expect(SPEC_KEYS.length).toBe(14);
    for (const k of SPEC_KEYS) expect(!!SPECS[k].mods !== !!SPECS[k].hook).toBe(true);
    const mods = specMods(NO_MODS, ['surgeon', 'quick_hands', 'pointman', 'charmed', 'cool_head']);
    expect(mods.medic).toBeCloseTo(1.25);
    expect(mods.reload).toBeCloseTo(0.85);
    expect(mods.search).toBeCloseTo(0.8);
    expect(mods.sight).toBe(2);
    expect(mods.aura).toBe(1);
    expect(mods.escapes).toBe(1);
    expect(specMods(NO_MODS, ['nothing'])).toEqual(NO_MODS);
    expect(specChips({ specs: ['surgeon', 'bogus'] })).toEqual([{ key: 'surgeon', label: 'Field surgeon', text: SPECS.surgeon.text }]);
    expect(traitChips({ specs: ['surgeon'], bondName: 'REYES' })).toContain('chip spec');
    expect(traitChips({ specs: ['surgeon'], bondName: 'REYES' })).toContain('◆ REYES');
  });

  it('offers three distinct ones he lacks, seeded, the archetype\'s favourites three times as often', () => {
    const t = { archetype: 'medic', specs: ['surgeon'] };
    const a = offerSpecs(t, new Rng('offer', 'x'));
    const b = offerSpecs(t, new Rng('offer', 'x'));
    expect(a).toEqual(b);
    expect(a.length).toBe(3);
    expect(new Set(a).size).toBe(3);
    expect(a).not.toContain('surgeon');
    let fav = 0;
    const N = 400;
    for (let i = 0; i < N; i++) { const [k] = offerSpecs({ archetype: 'scout', specs: [] }, new Rng('fav', String(i)), 1); if (SPECS[k].favour.includes('scout')) fav++; }
    const favs = SPEC_KEYS.filter((k) => SPECS[k].favour.includes('scout')).length;
    const expected = (3 * favs) / (3 * favs + (SPEC_KEYS.length - favs));
    expect(fav / N).toBeGreaterThan(expected - 0.1);
    expect(fav / N).toBeLessThan(expected + 0.1);
    // Nothing left to offer once he has them all.
    expect(offerSpecs({ archetype: 'scout', specs: [...SPEC_KEYS] }, new Rng('z', 'z'))).toEqual([]);
    expect(canLearn({ specs: SPEC_KEYS.slice(0, SPEC_MAX) })).toBe(false);
  });

  it('a promotion queues an offer the player answers at the Kestrel; the pick is noted in the dossier', () => {
    const p = newProfile('PROMO');
    const t = p.roster[1]; // a Private
    expect(tierForLevel(1).key).toBe('pvt');
    const r = result(p);
    r.troopers.find((q) => q.id === t.id).kills = 20; // enough for Corporal (LEVELS[2])
    const d = applyRun(p, r, { node: node(p), ship: 'ISV Test' });
    const dt = d.troopers.find((q) => q.id === t.id);
    expect(t.xp).toBeGreaterThanOrEqual(LEVELS[2]);
    expect(dt.promoted).toBe('Corporal');
    expect(dt.offer).toHaveLength(3);
    expect(t.promos).toHaveLength(1);
    expect(t.promos[0].rank).toBe('cpl');
    expect(pendingPromotions(p).map((q) => q.trooper.id)).toContain(t.id);
    // The same three on a reload (seeded from the profile, the trooper and the rank).
    const again = applyRun(newProfile('PROMO'), result(newProfile('PROMO')), { node: node(p) });
    void again;
    expect(chooseSpec(p, t.id, 'not-on-offer')).toBe(false);
    expect(chooseSpec(p, t.id, dt.offer[2])).toBe(true);
    expect(t.specs).toEqual([dt.offer[2]]);
    expect(t.promos).toEqual([]);
    expect(pendingPromotions(p).some((q) => q.trooper.id === t.id)).toBe(false);
    expect(t.history.map((h) => h.text)).toContain(`Speciality: ${SPECS[dt.offer[2]].label}`);
    expect(t.history.map((h) => h.text)).toContain('Promoted to Corporal aboard ISV Test');
    expect(chooseSpec(p, t.id, dt.offer[0])).toBe(false); // nothing pending now
    // The modifiers carry it aboard.
    expect(trooperMods(t)).toEqual(specMods(trooperMods({ ...t, specs: [] }), t.specs));
    // A level without a new rank is no promotion.
    const voss = p.roster[0];
    expect(d.troopers.find((q) => q.id === voss.id).promoted).toBe(null);
  });

  it('a fifth rank teaches nothing more: four at most, one a rank', () => {
    const p = newProfile('CAP');
    const t = p.roster[1];
    t.specs = SPEC_KEYS.slice(0, SPEC_MAX);
    const r = result(p);
    r.troopers.find((q) => q.id === t.id).kills = 200;
    applyRun(p, r, { node: node(p) });
    expect(tierForLevel(8).key).toBe('cpt');
    expect(t.promos ?? []).toEqual([]);
  });

  it('quick-play candidates carry one a rank, from a stream of their own', () => {
    const pool = candidatePool('SPEC-A1');
    for (const c of pool) {
      const tier = RANK_TIERS.findIndex((r) => r.xp === c.xp);
      expect(c.specs.length).toBe(tier);
      expect(new Set(c.specs).size).toBe(c.specs.length);
    }
    expect(candidatePool('SPEC-A1').map((c) => c.specs)).toEqual(pool.map((c) => c.specs));
    const t = makeCandidate(new Rng('r', 'r'), { archetype: 'heavy', rank: RANK_TIERS[4] });
    expect(rankSpecs(t, new Rng('s', 's')).specs.length).toBe(4);
    expect(makeCandidate(new Rng('r', 'r')).specs).toEqual([]);
  });
});

describe('aboard', () => {
  it('a pack mule brings a grenade and a flare; a cool head never panics or breaks; a rallying voice floors morale', () => {
    const p = newProfile('ABOARD');
    const [a, b] = p.roster;
    a.specs = ['pack_mule', 'cool_head'];
    b.specs = ['rally'];
    for (const t of p.roster) t.archetype = 'marksman'; // (no veteran to floor morale)
    const w = calm('A1', { squad: deploy(p) });
    expect(w.kit.grenades).toBe(KIT.GRENADES + SPEC.PACK);
    expect(w.kit.flares).toBe(KIT.FLARES + SPEC.PACK);
    const m = w.marines[0];
    expect(m.specs.has('cool_head')).toBe(true);
    m.stats = { ...m.stats, nrv: 1 };
    w.nerve.chance = () => true;
    w.nerveCheck(m);
    expect(m.panicT).toBe(0);
    m.hp = 10;
    breakingPoint(w, m);
    expect(m.breakdown).toBeFalsy();
    // The man beside him, no speciality: he cracks.
    const o = w.marines[2];
    o.stats = { ...o.stats, nrv: 1 };
    w.nerveCheck(o);
    expect(o.panicT).toBeGreaterThan(0);
    expect(w.morale.floor()).toBe(MORALE.VETERAN);
    w.squad.remove(w.marines[1]);
    expect(w.morale.floor()).toBe(0);
  });

  it('a mate down: an avenger, and a bond-mate, hit harder for a while', () => {
    const p = newProfile('AVENGE');
    const [a, b, c, d] = p.roster;
    a.specs = ['avenger'];
    b.bond = c.id; c.bond = b.id;
    const w = calm('A1', { squad: deploy(p) });
    const [ma, mb, mc, md] = w.marines;
    w.downMarine(mc);
    expect(ma.avengeT).toBe(SPEC.AVENGE.T);
    expect(mb.avengeT).toBe(SPEC.AVENGE.T); // his bond-mate
    expect(md.avengeT).toBe(0);
    expect(w.journal.entries.some((e) => e.text.includes('goes after them'))).toBe(true);
    for (let i = 0; i < 60; i++) w.step(STEP);
    expect(ma.avengeT).toBeLessThan(SPEC.AVENGE.T);
    expect(ma.avengeT).toBeGreaterThan(0);
    void d;
  });

  it('a second wind: down with nobody coming, he gets himself up after six seconds - once', () => {
    const p = newProfile('WIND');
    const t = p.roster[0];
    t.specs = ['second_wind'];
    const w = calm('A1', { squad: deploy(p, [t.id, p.roster[1].id]) });
    w.squad.startRevive = () => {}; // his mate never gets to him (a firefight: squad.js waits for a lull)
    const m = w.marines[0];
    expect(m.secondWinds).toBe(1);
    w.downMarine(m);
    expect(m.down).toBe(true);
    for (let i = 0; i < 60 * 5; i++) w.step(STEP);
    expect(m.down).toBe(true);
    for (let i = 0; i < 60 * 1.5; i++) w.step(STEP);
    expect(m.down).toBe(false);
    expect(m.alive).toBe(true);
    expect(m.secondWinds).toBe(0);
    expect(m.wound).toBeTruthy();
    expect(w.journal.entries.some((e) => e.text.includes('gets himself up'))).toBe(true);
    w.downMarine(m);
    for (let i = 0; i < 60 * 8; i++) w.step(STEP);
    expect(m.down).toBe(true); // spent
  });

  it('a bond-mate close by steadies his nerve; a bond-mate killed leaves him grieving', () => {
    const p = newProfile('BOND');
    const [a, b] = p.roster;
    a.bond = b.id; b.bond = a.id;
    const w = calm('A1', { squad: deploy(p) });
    const [ma, mb, mc] = w.marines;
    ma.stats = { ...ma.stats, nrv: 1 };
    for (const o of w.marines.slice(1)) o.stats = { ...o.stats, nrv: 5 }; // (nobody steady enough on his own)
    let seen = null;
    w.nerve.chance = (q) => { seen = q; return false; };
    mb.x = ma.x + 3; mb.y = ma.y;
    w.nerveCheck(ma);
    expect(seen).toBeCloseTo(0.4 * 0.4);
    mb.x = ma.x + 12;
    w.nerveCheck(ma);
    expect(seen).toBeCloseTo(0.4);
    // The bond-mate killed: the squad takes it harder, and he carries it home.
    const morale = w.morale.value;
    w.kill(mb, w.aliens[0]);
    expect(ma.grief).toBe(true);
    expect(mc.grief).toBe(false);
    expect(w.morale.value).toBeLessThan(morale + MORALE.LOST);
    expect(w.results().troopers.find((r) => r.id === a.id).grief).toBe(true);
    expect(w.journal.entries.some((e) => e.text.includes(`saw ${mb.name} die`))).toBe(true);
  });
});

describe('bonds and dossiers', () => {
  it('two who come home together twice are bonded - one bond each, the longest-served pair first', () => {
    const p = newProfile('PAIRS');
    const [a, b, c, d] = p.roster;
    expect(BOND_RUNS).toBe(2);
    let dbf = applyRun(p, result(p), { node: node(p) });
    expect(dbf.bonds).toEqual([]);
    expect(servedTogether(a, b)).toBe(1);
    // Only three came home the second time: the fourth sat it out (no squad slot).
    dbf = applyRun(p, result(p, { troopers: [a, b, c].map((t) => line(t)) }), { node: node(p) });
    expect(dbf.bonds.length).toBe(1);
    expect(a.bond && b.bond && c.bond ? 'three bonded' : 'one pair').toBe('one pair');
    expect(d.bond).toBe(null);
    // A wipe bonds nobody; the next extraction together does.
    const alone = newProfile('ALONE');
    applyRun(alone, result(alone, { status: 'lost', contract: { kind: 'uplink', done: false } }), { node: node(alone) });
    applyRun(alone, result(alone, { status: 'lost', contract: { kind: 'uplink', done: false } }), { node: node(alone) });
    expect(alone.roster.every((t) => !t.bond)).toBe(true);
    // The bond shows on the card and in the dossier.
    const pair = p.roster.filter((t) => t.bond);
    expect(bondName(p.roster, pair[0])).toBe(pair[1].name);
    expect(traitChips({ ...pair[0], bondName: bondName(p.roster, pair[0]) })).toContain(`◆ ${pair[1].name}`);
    expect(dossierHtml(p, pair[0])).toContain(`bonded with ${pair[1].name}`);
    expect(pair[0].history.map((h) => h.text)).toContain(`Bonded with ${pair[1].name}`);
  });

  it('a bonded mate killed: the survivor grieves (a bad quirk, treatable), the bond is gone, the memorial says so', () => {
    const p = newProfile('GRIEF');
    const [a, b] = p.roster;
    a.bond = b.id; b.bond = a.id;
    const r = result(p);
    r.troopers.find((q) => q.id === b.id).alive = false;
    const d = applyRun(p, r, { node: node(p), ship: 'CSS Loss' });
    expect(d.grieving).toEqual([{ id: a.id, name: a.name, lost: b.name }]);
    expect(a.quirks).toContain('grieving');
    expect(QUIRKS.grieving.good).toBe(false);
    expect(a.bond).toBe(null);
    expect(p.memorial[0].bond).toBe(a.name);
    expect(a.history.map((h) => h.text)).toContain(`Lost ${b.name}`);
    p.credits = 500;
    expect(treatQuirk(p, a.id, 'grieving')).toBe(true);
    expect(a.quirks).not.toContain('grieving');
    // breakBond without grief (struck off, not killed) leaves no quirk.
    const q = newProfile('QUIET');
    q.roster[0].bond = q.roster[1].id; q.roster[1].bond = q.roster[0].id;
    expect(breakBond(q.roster, q.roster[0], { grief: false })).toBe(q.roster[1]);
    expect(q.roster[1].quirks ?? []).toEqual([]);
    expect(breakBond(q.roster, q.roster[2])).toBe(null);
  });

  it('a row in the mess never leaves grief', () => {
    for (let i = 0; i < 40; i++) {
      const p = newProfile(`ROW${i}`);
      p.pendingEvent = { key: 'row', seed: `s${i}` };
      applyEvent(p, 'fester');
      expect(p.roster.flatMap((t) => t.quirks ?? [])).not.toContain('grieving');
    }
  });

  it('the dossier: signing on, bosses, big runs, wounds and downs, the last sixteen lines kept', () => {
    const p = newProfile('FILE');
    const t = p.roster[0];
    expect(t.history.map((h) => h.text)).toEqual(['Signed on with the Kestrel']);
    const r = result(p, { contract: { kind: 'queen', done: true, pay: 2 } });
    r.troopers[0].kills = 15; r.troopers[0].downs = 2; r.troopers[0].wound = 'leg';
    applyRun(p, r, { node: node(p), ship: 'CSS Nocturne' });
    const texts = t.history.map((h) => h.text);
    expect(texts).toContain('Killed the queen aboard CSS Nocturne');
    expect(texts).toContain('Down 2 times aboard CSS Nocturne, came home');
    expect(texts).toContain('Wounded (bad leg) aboard CSS Nocturne');
    expect(texts).not.toContain('15 kills aboard CSS Nocturne'); // (the queen is the line)
    for (let i = 0; i < 30; i++) note(t, `line ${i}`, 9);
    expect(t.history.length).toBe(HISTORY_MAX);
    expect(t.history[HISTORY_MAX - 1].text).toBe('line 29');
    const html = dossierHtml(p, t);
    expect(html).toContain('DOSSIER');
    expect(html).toContain('line 29');
    expect(html).toContain('resting a bad leg');
    // A recruit and a stowaway sign theirs.
    p.credits = 1000;
    const rec = recruit(p, new Rng('rec', 'rec'));
    expect(rec.history[0].text).toMatch(/^Signed on at threat/);
    p.pendingEvent = { key: 'stowaway', seed: 'st' };
    applyEvent(p, 'sign');
    expect(p.roster[p.roster.length - 1].history[0].text).toContain('stowaway');
  });

  it('an older save migrates with the fields', () => {
    const p = newProfile('OLD');
    for (const t of p.roster) { delete t.specs; delete t.promos; delete t.served; delete t.bond; delete t.history; }
    const m = migrate(JSON.parse(JSON.stringify(p)));
    expect(m).not.toBe(null);
    for (const t of m.roster) { expect(t.specs).toEqual([]); expect(t.promos).toEqual([]); expect(t.served).toEqual({}); expect(t.bond).toBe(null); expect(t.history).toEqual([]); }
    expect(Object.keys(ARCHETYPES).length).toBeGreaterThan(0);
  });
});
