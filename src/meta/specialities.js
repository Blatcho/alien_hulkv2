// Specialities: what a trooper learns at each promotion. A rank earned (meta/ranks.js tiers,
// by XP) offers three of these, seeded, and the player picks one at the Kestrel before the next
// launch - the one choice the campaign gives about who a trooper becomes (his stats grow on
// their own, his quirks happen to him). Up to four, one a rank, Corporal to Captain; a quick-play
// candidate of rank comes with his already picked (meta/candidates.js).
//
// Each one either folds into his modifiers (mods: the same terms as sim/stats.js statsToMods
// and meta/quirks.js) or is a flag the simulation reads (hook: sim/world.js, combat.js,
// breakdown.js, morale.js). `favour` lists the archetypes it comes up for three times as often.
export const SPEC_MAX = 4;

export const SPECS = {
  cool_head:   { label: 'Cool head', text: 'Never panics, never breaks: clawed half to death, he keeps firing.', hook: true, favour: ['veteran', 'breacher'] },
  second_wind: { label: 'Second wind', text: 'Down and nobody coming: once a run, he gets himself up after six seconds.', hook: true, favour: ['heavy', 'brawler', 'rookie'] },
  avenger:     { label: 'Avenger', text: 'A squad-mate down: his rounds hit a fifth harder for twenty seconds.', hook: true, favour: ['gunner', 'duelist'] },
  ambusher:    { label: 'Ambusher', text: 'A round into anything that hasn\'t noticed the squad hits for 1.6x.', hook: true, favour: ['marksman', 'scout'] },
  rally:       { label: 'Rallying voice', text: 'While he stands, squad morale never breaks - shaken at worst, like a veteran\'s.', hook: true, favour: ['veteran', 'medic'] },
  pack_mule:   { label: 'Pack mule', text: 'Carries a grenade and a flare over issue for the squad.', hook: true, favour: ['heavy', 'rookie'] },
  surgeon:     { label: 'Field surgeon', text: 'His stims heal a quarter more and he gets a man up a quarter quicker.', mods: { medic: 1.25 }, favour: ['medic', 'tech'] },
  quick_hands: { label: 'Quick hands', text: 'Reloads 15% faster, searches 20% faster.', mods: { reload: 0.85, search: 0.8 }, favour: ['tech', 'scout', 'duelist'] },
  pointman:    { label: 'Point man', text: 'Two metres more torch, a metre more awareness: he sees them first.', mods: { sight: 2, aura: 1 }, favour: ['scout', 'marksman'] },
  iron_lungs:  { label: 'Iron lungs', text: 'A third more breath, and running costs him a fifth less of it.', mods: { stamina: 1.3, drain: 0.8 }, favour: ['scout', 'breacher'] },
  hard_target: { label: 'Hard target', text: 'Takes a tenth less from every claw, and ten more health.', mods: { armor: 0.9, hp: 10 }, favour: ['heavy', 'brawler'] },
  charmed:     { label: 'Charmed', text: 'Walks away from one more killing blow a run.', mods: { escapes: 1 }, favour: ['rookie'] },
  scavenger:   { label: 'Scavenger', text: 'Finds come up a grade better 8% more often; searches 10% quicker.', mods: { find: 0.08, search: 0.9 }, favour: ['tech', 'rookie'] },
  sure_feet:   { label: 'Sure feet', text: 'Ladders and stairs 30% quicker.', mods: { climb: 1.3 }, favour: ['scout', 'duelist'] },
};
export const SPEC_KEYS = Object.keys(SPECS);
const ADD = new Set(['crit', 'find', 'aura', 'sight', 'hp', 'escapes']);

/** Fold a trooper's specialities into his modifiers (multiplying, or adding for additive terms). */
export function specMods(mods, specs = []) {
  const out = { ...mods };
  for (const k of specs) {
    const s = SPECS[k];
    if (!s?.mods) continue;
    for (const [m, v] of Object.entries(s.mods)) out[m] = ADD.has(m) ? (out[m] ?? 0) + v : (out[m] ?? 1) * v;
  }
  return out;
}

/**
 * Three to choose from for a trooper (none he has), his archetype's favourites weighted up.
 * Seeded by the caller (the profile's seed, the trooper and the rank, so a reload offers the same).
 */
export function offerSpecs(t, rng, n = 3) {
  const have = new Set(t.specs ?? []);
  const pool = SPEC_KEYS.filter((k) => !have.has(k));
  const picks = [];
  while (picks.length < n && pool.length) {
    const k = rng.weighted(pool.map((key) => [key, SPECS[key].favour?.includes(t.archetype) ? 3 : 1]));
    picks.push(k);
    pool.splice(pool.indexOf(k), 1);
  }
  return picks;
}

/** Has he room for another (one a rank, SPEC_MAX at most)? */
export const canLearn = (t) => (t.specs ?? []).length < SPEC_MAX;

/** The chips on a card: [{key, label, text}]. */
export const specChips = (t) => (t.specs ?? []).filter((k) => SPECS[k]).map((k) => ({ key: k, label: SPECS[k].label, text: SPECS[k].text }));
