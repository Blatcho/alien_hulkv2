// Campaign profile: everything that survives between runs. Pure data + rules (no DOM), so it
// is unit-testable; storage is a thin localStorage wrapper at the bottom.
//
// Loop: Command (spend, recruit, equip, pick a derelict) -> run -> Debrief (credits, XP and
// rank, stats grown by learning by doing, permadeath) -> Command. Extraction raises the threat.
// Troopers and their stats live in meta/candidates.js; what a promotion lets them learn in
// meta/specialities.js; bonds between them and their dossiers in meta/bonds.js.
import { Rng } from '../core/rng.js';
import { ARCHETYPES, makeCandidate, normStats, starterSquad } from './candidates.js';
import { grow } from './growth.js';
import { tierForLevel } from './ranks.js';
import { SPECS, canLearn, offerSpecs, specMods } from './specialities.js';
import { breakBond, note, serveTogether } from './bonds.js';
import { statsToMods } from '../sim/stats.js';
import { evaluateBonuses } from '../gen/contracts.js';
import { advanceSector, makeSector, sectorCleared } from './sector.js';
import { TREAT_COST, QUIRKS, earnQuirk, quirkMods } from './quirks.js';
import { rollEvent } from './events.js';
import { rollWeapon } from '../sim/loot.js';

export { starterSquad };
export const PROFILE_VERSION = 3;
const STORE_KEY = 'hullbreach.profile.v1';
const RUN_KEY = 'hullbreach.run.v1';

// ------------------------------------------------------------------ progression tables

export const LEVELS = [0, 100, 250, 450, 700, 1000, 1400, 1900]; // XP needed for level i+1
// Ranks by level (meta/ranks.js): PVT. PVT. CPL. CPL. SGT. SGT. LT. CPT.

export const XP = { KILL: 12, SURVIVE: 60, OBJECTIVE: 90, RESCUE: 40, CLEAR: 60 };

export const UPGRADES = {
  armor:   { label: 'Armour plating', text: '+10 max HP per tier (all troopers)', costs: [150, 320, 600] },
  stims:   { label: 'Stim supply', text: '+1 stim-pack per tier', costs: [120, 260, 480] },
  cooling: { label: 'Suit cooling', text: '+20% stamina per tier', costs: [100, 220, 420] },
  neural:  { label: 'Neural link', text: 'High alert burns energy 15% slower per tier', costs: [140, 300, 560] },
  tracker: { label: 'Tracker boost', text: '+5 m motion-tracker range per tier', costs: [90, 200, 380] },
  salvage: { label: 'Salvage crew', text: '+15% salvage value per tier', costs: [160, 340, 640] },
  medbay:  { label: 'Kestrel medbay', text: 'Wounds heal on the way home (else a wounded trooper sits a run out)', costs: [220] },
};

// ------------------------------------------------------------------ troopers

export function levelFor(xp) {
  let lvl = 1;
  for (let i = 1; i < LEVELS.length; i++) if (xp >= LEVELS[i]) lvl = i + 1;
  return lvl;
}

export function rankFor(level) { return tierForLevel(level).abbr; }

/** A new random trooper (any archetype). */
export const makeTrooper = (rng, opts) => makeCandidate(rng, opts);

/** Simulation modifiers for a roster entry (sim/stats.js). */
export const trooperMods = (t) => specMods(quirkMods(statsToMods(t.stats, t.loadout?.weapon), t.quirks ?? []), t.specs ?? []);

// ------------------------------------------------------------------ profile

/**
 * A fresh campaign. `issue`: the weapons the service record has earned (meta/record.js
 * issueWeapons), one of each in the armoury from the start.
 */
export function newProfile(seed = Date.now().toString(36), { issue = [] } = {}) {
  const q = new Rng(seed, 'quartermaster');
  const roster = starterSquad(seed);
  for (const t of roster) note(t, 'Signed on with the Kestrel', 0);
  return {
    version: PROFILE_VERSION, seed, credits: 150, threat: 0, runs: 0, wins: 0, bestThreat: 0,
    roster, squad: null, memorial: [], stash: issue.map((w) => rollWeapon(q, { cls: w.cls, rarity: w.rarity })),
    upgrades: { armor: 0, stims: 0, cooling: 0, neural: 0, tracker: 0, salvage: 0, medbay: 0 },
    totals: { kills: 0, rescued: 0, salvage: 0, credits: 0 }, seedCounter: 0,
    sector: makeSector(seed, 0), sectors: 0, // the map (meta/sector.js), and sectors cleared
    relics: [], pendingEvent: null, lastEvent: null, boon: null, // meta/relics.js, meta/events.js
    heat: [], // the conditions last run under (meta/heat.js), remembered
  };
}

/** Fit to deploy: alive, and not sitting a run out with a wound. */
export const fit = (t) => t.alive && !(t.rest > 0);

export function deployable(profile) {
  const alive = profile.roster.filter(fit);
  const chosen = (profile.squad ?? []).map((id) => alive.find((t) => t.id === id)).filter(Boolean);
  for (const t of alive) if (chosen.length < 4 && !chosen.includes(t)) chosen.push(t);
  return chosen.slice(0, 4);
}

export function recruitCost(profile) { return 90 + 30 * profile.roster.filter((t) => t.alive).length; }

/**
 * Three volunteers to choose from (stable until one of them signs on), of the archetypes
 * given (the service record's unlocked ones, meta/record.js; all of them by default).
 */
export function recruitOffers(profile, archetypes = null) {
  const rng = new Rng(`${profile.seed}/${profile.recruits ?? 0}`, 'recruit');
  const taken = new Set(profile.roster.map((t) => t.name));
  return [0, 1, 2].map(() => {
    const t = makeCandidate(rng, { archetypes });
    for (let k = 0; k < 10 && taken.has(t.name); k++) t.name = makeCandidate(rng, { archetypes }).name;
    taken.add(t.name);
    return t;
  });
}

/** Sign on a recruit: one of recruitOffers(), or a random one from an Rng. */
export function recruit(profile, pick) {
  const cost = recruitCost(profile);
  const free = profile.roster.filter((t) => t.alive).length < 4; // never soft-lock a campaign
  if (!free && profile.credits < cost) return null;
  if (!free) profile.credits -= cost;
  const t = typeof pick?.next === 'function' ? makeCandidate(pick) : pick;
  note(t, `Signed on at threat ${profile.threat}`, profile.runs);
  profile.roster.push(t);
  profile.recruits = (profile.recruits ?? 0) + 1;
  return t;
}

export function upgradeCost(profile, key) {
  const tier = profile.upgrades[key];
  return UPGRADES[key].costs[tier] ?? null;
}

export function buyUpgrade(profile, key) {
  const cost = upgradeCost(profile, key);
  if (cost === null || profile.credits < cost) return false;
  profile.credits -= cost;
  profile.upgrades[key]++;
  return true;
}

/** Swap a stashed weapon onto a trooper (their old one goes to the stash). */
export function equipFromStash(profile, trooperId, stashIndex) {
  const t = profile.roster.find((q) => q.id === trooperId);
  const item = profile.stash[stashIndex];
  if (!t || !item) return false;
  profile.stash.splice(stashIndex, 1);
  if (t.weaponItem && t.weaponItem.rarity !== 'common') profile.stash.push(t.weaponItem);
  t.weaponItem = item;
  t.loadout.weapon = item.cls;
  return true;
}

/**
 * Fold a finished run into the profile. `result` comes from World.results(); `options`: node
 * (the sector node), bonuses, ship (its name, for the dossiers).
 * Returns a debrief: credit lines, per-trooper XP/level changes (a promotion, with a speciality
 * to choose), deaths, the bonds made, the grieving.
 */
export function applyRun(profile, result, options = {}) {
  const won = result.status === 'won';
  const ship = options.ship ? ` aboard ${options.ship}` : '';
  const lines = [];
  const add = (label, value) => { if (value) lines.push({ label, value: Math.round(value) }); };
  const mult = result.rewardMult ?? 1;
  const contract = result.contract ?? { kind: 'uplink', done: won };
  add('Credits recovered', result.credits);
  if (won) {
    add('Salvage sold', result.salvage * (1 + 0.15 * profile.upgrades.salvage));
    // The contract pays only done (gen/contracts.js): a squad that came home without it keeps what it found.
    if (contract.done !== false) add(`Contract: ${contract.label ?? 'nav-lock'}`, (250 + 120 * profile.threat) * mult * (contract.pay ?? 1));
    else lines.push({ label: `Contract failed${contract.failedWhy ? ` (${contract.failedWhy})` : ''}`, value: 0 });
    add('Civilians rescued', result.rescued * 200);
    for (const b of evaluateBonuses(options.bonuses ?? [], result)) if (b.earned) add(`Bonus: ${b.label}`, b.pay);
    if (result.cleared) add('Ship cleared bonus', 0); // (already paid into credits during the run)
  } else {
    add('Insurance (25%)', -(result.credits * 0.75));
  }
  const earned = lines.reduce((s, l) => s + l.value, 0);
  profile.credits = Math.max(0, profile.credits + earned);
  profile.totals.credits += Math.max(0, earned);
  profile.totals.kills += result.kills;
  profile.totals.rescued += won ? result.rescued : 0;
  profile.runs++;
  if (won) {
    profile.wins++;
    profile.threat++;
    profile.bestThreat = Math.max(profile.bestThreat, profile.threat);
    profile.stash.push(...result.stash);
  }
  // The sector (meta/sector.js): the Kestrel moves on a win, the front advances either way;
  // the boss hulk cleared opens the next sector.
  let sector = null;
  if (profile.sector && options.node !== undefined && options.node !== null) {
    sector = advanceSector(profile.sector, options.node, won);
    if (sector.cleared) {
      profile.sectors = (profile.sectors ?? 0) + 1;
      profile.sector = makeSector(profile.seed, profile.sectors);
      sector.next = true;
    }
  }

  // Relics (meta/relics.js): what the squad found comes home with it; a wipe loses them all.
  if (won) profile.relics = [...new Set([...(profile.relics ?? []), ...(result.relics ?? [])])];
  else profile.relics = [];
  // Wounds: a trooper who sat a run out is fit again; a medbay aboard heals the rest on the way home.
  for (const t of profile.roster) if (t.rest > 0 && !result.troopers.some((r) => r.id === t.id)) { t.rest--; if (t.rest <= 0) { t.rest = 0; t.wound = null; } }
  const quirkRng = new Rng(`${profile.seed}/${profile.runs}`, 'quirks');
  const troopers = [];
  const grieving = [];
  const boss = won && result.contract?.done !== false && (result.contract?.kind === 'queen' || result.contract?.kind === 'praetorian') ? result.contract.kind : null;
  for (const r of result.troopers) {
    const t = profile.roster.find((q) => q.id === r.id);
    if (!t) continue;
    const before = levelFor(t.xp);
    let xp = r.kills * XP.KILL;
    if (r.alive) xp += XP.SURVIVE;
    if (won && r.alive) xp += XP.OBJECTIVE + XP.RESCUE * result.rescued + (result.cleared ? XP.CLEAR : 0);
    t.kills += r.kills;
    t.runs++;
    if (!r.alive) {
      t.alive = false;
      // His bond-mate (meta/bonds.js) grieves - a bad quirk - and the bond is gone.
      const mate = breakBond(profile.roster, t, { grief: true, run: profile.runs });
      if (mate) grieving.push({ id: mate.id, name: mate.name, lost: t.name });
      profile.memorial.push({ name: t.name, rank: rankFor(before), kills: t.kills, runs: t.runs, threat: profile.threat - (won ? 1 : 0), cause: r.cause ?? 'KIA', specs: [...(t.specs ?? [])], bond: mate?.name ?? null });
      troopers.push({ id: t.id, name: t.name, died: true, xp: 0 });
      continue;
    }
    t.xp += xp;
    // The dossier (meta/bonds.js note): what this run was for him.
    if (boss) note(t, `Killed the ${boss === 'queen' ? 'queen' : 'praetorian'}${ship}`, profile.runs);
    else if (r.kills >= 10) note(t, `${r.kills} kills${ship}`, profile.runs);
    if (r.downs > 0) note(t, `Down${r.downs > 1 ? ` ${r.downs} times` : ''}${ship}${won ? ', came home' : ''}`, profile.runs);
    if (won && r.weaponItem) t.weaponItem = r.weaponItem; // keep what they carried home
    if (r.downs > 0) t.downsEver = (t.downsEver ?? 0) + r.downs;
    // A wound carried home: healed by the Kestrel's medbay, else he sits the next run out.
    let wound = null;
    if (won && r.wound) { if (profile.upgrades.medbay > 0) wound = 'healed'; else { t.wound = r.wound; t.rest = 1; wound = r.wound; note(t, `Wounded (bad ${r.wound})${ship}`, profile.runs); } }
    const after = levelFor(t.xp);
    const gains = grow(t, r.usage);               // learning by doing (meta/growth.js)
    const quirk = won ? earnQuirk(t, r, result.flags ?? {}, quirkRng) : null; // (meta/quirks.js)
    if (quirk) t.quirks = [...(t.quirks ?? []), quirk];
    // A new rank (meta/ranks.js): a speciality to choose at the Kestrel (meta/specialities.js),
    // three on offer, seeded so a reload offers the same three.
    const tier = tierForLevel(after);
    let promoted = null;
    if (tier !== tierForLevel(before)) {
      promoted = tier.name;
      note(t, `Promoted to ${tier.name}${ship}`, profile.runs);
      if (canLearn(t)) { t.promos = [...(t.promos ?? []), { rank: tier.key, offer: offerSpecs(t, new Rng(`${profile.seed}/${t.id}/${tier.key}`, 'speciality')) }]; }
    }
    troopers.push({ id: t.id, name: t.name, xp, before, after, gains, usage: r.usage ?? {}, wound, quirk, promoted, offer: promoted && t.promos?.length ? t.promos[t.promos.length - 1].offer : null });
  }
  // Everyone who came home together (meta/bonds.js): the pairs that have served long enough bond.
  const home = won ? result.troopers.filter((r) => r.alive).map((r) => profile.roster.find((q) => q.id === r.id)).filter((t) => t?.alive) : [];
  const bonds = serveTogether(home, profile.runs).map(([a, b]) => [a.name, b.name]);
  // Something may happen aboard the Kestrel before the next launch (meta/events.js).
  profile.pendingEvent = rollEvent(profile);
  profile.boon = null;
  profile.roster = profile.roster.filter((t) => t.alive);
  return { won, lines, earned, troopers, contract, sector, relics: won ? result.relics ?? [] : [], event: profile.pendingEvent, bonds, grieving };
}

/** The promotions waiting on a choice: [{trooper, rank, offer}] (meta/specialities.js). */
export const pendingPromotions = (profile) => profile.roster.filter((t) => t.alive && t.promos?.length).map((t) => ({ trooper: t, ...t.promos[0] }));

/** Pick a speciality for a promoted trooper: one of the three on offer. */
export function chooseSpec(profile, trooperId, key) {
  const t = profile.roster.find((q) => q.id === trooperId);
  const promo = t?.promos?.[0];
  if (!promo || !promo.offer.includes(key) || !SPECS[key] || (t.specs ?? []).includes(key) || !canLearn(t)) return false;
  t.specs = [...(t.specs ?? []), key];
  t.promos = t.promos.slice(1);
  note(t, `Speciality: ${SPECS[key].label}`, profile.runs);
  return true;
}

/** Treat a bad quirk at the Kestrel (meta/quirks.js): it costs, and it's gone. */
export function treatQuirk(profile, trooperId, key) {
  const t = profile.roster.find((q) => q.id === trooperId);
  if (!t || !QUIRKS[key] || QUIRKS[key].good || !(t.quirks ?? []).includes(key) || profile.credits < TREAT_COST) return false;
  profile.credits -= TREAT_COST;
  t.quirks = t.quirks.filter((k) => k !== key);
  return true;
}

// ------------------------------------------------------------------ migration

// Version 1 troopers had a trait and perks instead of stats: rebuild them on the archetype
// their weapon implies, trait -> core stats, perks -> stats earned on top.
const LEGACY_TRAIT = {
  veteran: { nrv: 1, acc: 1 }, twitchy: { per: 1, acc: -1 }, big: { str: 1, sta: 1, spd: -1 },
  nimble: { spd: 1, str: -1 }, eagle: { per: 1 }, steady: { acc: 1 },
};
const LEGACY_PERK = {
  steady: 'acc', quickdraw: 'per', tough: 'sta', reload: 'spd', hunter: 'str', bulwark: 'str',
  scavenger: 'int', pointman: 'per', medic: 'int', cool: 'nrv', lungs: 'sta',
};
const ARCH_BY_WEAPON = { carbine: 'veteran', heavy: 'heavy', breacher: 'breacher', marksman: 'marksman' };

export function migrate(p) {
  if (!p) return null;
  if (p.version === 1) {
    for (const t of p.roster ?? []) {
      const arch = ARCH_BY_WEAPON[t.loadout?.weapon] ?? 'veteran';
      const core = { ...ARCHETYPES[arch].core };
      for (const [k, v] of Object.entries(LEGACY_TRAIT[t.trait] ?? {})) core[k] += v;
      const stats = { ...core };
      for (const perk of t.perks ?? []) if (LEGACY_PERK[perk]) stats[LEGACY_PERK[perk]]++;
      t.archetype = arch;
      t.core = normStats(core);
      t.stats = normStats(stats);
      t.progress = {};
      delete t.trait;
      delete t.perks;
    }
    delete p.pendingPromotions;
    p.version = 2;
  }
  if (p.version === 2) {
    // Version 3: the sector map (meta/sector.js). A campaign in flight starts its first sector now.
    p.sector = makeSector(p.seed ?? 'kestrel', 0);
    p.sectors = 0;
    p.version = 3;
  }
  if (p.version === 3) {
    p.relics ??= [];
    (p.upgrades ??= { armor: 0, stims: 0, cooling: 0, neural: 0, tracker: 0, salvage: 0, medbay: 0 }).medbay ??= 0;
    p.pendingEvent ??= null;
    p.lastEvent ??= null;
    p.boon ??= null;
    p.heat ??= [];
    // Specialities, bonds and dossiers (meta/specialities.js, meta/bonds.js).
    for (const t of p.roster ?? []) { t.specs ??= []; t.promos ??= []; t.served ??= {}; t.bond ??= null; t.history ??= []; }
  }
  return p.version === PROFILE_VERSION ? p : null;
}

// ------------------------------------------------------------------ storage

const storage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

export function loadProfile() {
  try {
    const raw = storage()?.getItem(STORE_KEY);
    return migrate(raw ? JSON.parse(raw) : null);
  } catch { return null; }
}

export function saveProfile(p) {
  try { storage()?.setItem(STORE_KEY, JSON.stringify(p)); } catch { /* private mode: play on without saving */ }
}

export function clearProfile() {
  try { storage()?.removeItem(STORE_KEY); storage()?.removeItem(RUN_KEY); } catch { /* ignore */ }
}

/** The run the Command screen launched (read once by the game page). */
export function saveRun(run) { try { storage()?.setItem(RUN_KEY, JSON.stringify(run)); } catch { /* ignore */ } }
export function loadRun() { try { return JSON.parse(storage()?.getItem(RUN_KEY) ?? 'null'); } catch { return null; } }
