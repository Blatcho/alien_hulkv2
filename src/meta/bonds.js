// Bonds and the dossier: what troopers are to each other, and what each one has been through.
//
// Bonds: two troopers who come home together BOND_RUNS times are bonded (one bond each, the
// pair that has served together longest first). Aboard, a bonded mate close by steadies a
// man's nerve (world.nerveCheck); a bonded mate down sends the other into a fury (config
// SPEC.AVENGE, like the Avenger speciality); a bonded mate killed leaves the survivor grieving
// (meta/quirks.js 'grieving', a bad quirk, treated like any other) and the bond gone.
//
// The dossier: a few lines of history on every trooper (`history`: [{run, text}], newest
// last, HISTORY_MAX kept) - signing on, promotions, specialities, bonds, wounds, bosses killed -
// shown on the Kestrel tab (ui/dossier.js). Pure data, no DOM.
export const BOND_RUNS = 2;
export const HISTORY_MAX = 16;

/** A line in a trooper's dossier. */
export function note(t, text, run = 0) {
  t.history ??= [];
  t.history.push({ run, text });
  if (t.history.length > HISTORY_MAX) t.history.splice(0, t.history.length - HISTORY_MAX);
}

/** The runs two troopers have come home from together. */
export const servedTogether = (a, b) => a.served?.[b.id] ?? 0;

/**
 * After a run everyone on `home` (roster entries, alive and extracted) came home from
 * together: count it, and bond the pairs that have earned it. Returns the new bonds
 * ([[a, b], ...]) for the debrief.
 */
export function serveTogether(home, run = 0) {
  for (const a of home) {
    a.served ??= {};
    for (const b of home) if (b !== a) a.served[b.id] = (a.served[b.id] ?? 0) + 1;
  }
  const bonds = [];
  // The pair that has served together longest bonds first; ties go to the earlier names.
  const pairs = [];
  for (let i = 0; i < home.length; i++) for (let j = i + 1; j < home.length; j++) pairs.push([home[i], home[j]]);
  pairs.sort((p, q) => servedTogether(q[0], q[1]) - servedTogether(p[0], p[1]) || (p[0].name + p[1].name).localeCompare(q[0].name + q[1].name));
  for (const [a, b] of pairs) {
    if (a.bond || b.bond || servedTogether(a, b) < BOND_RUNS) continue;
    a.bond = b.id;
    b.bond = a.id;
    note(a, `Bonded with ${b.name}`, run);
    note(b, `Bonded with ${a.name}`, run);
    bonds.push([a, b]);
  }
  return bonds;
}

/** A trooper is gone (killed, or struck off): his bond-mate loses the bond, and grieves if `grief`. */
export function breakBond(roster, t, { grief = true, run = 0 } = {}) {
  if (!t.bond) return null;
  const mate = roster.find((q) => q.id === t.bond);
  t.bond = null;
  if (!mate) return null;
  mate.bond = null;
  if (grief) {
    mate.quirks = [...(mate.quirks ?? []), 'grieving'];
    note(mate, `Lost ${t.name}`, run);
  }
  return mate;
}

/** The name of a trooper's bond-mate (for his card), or null. */
export const bondName = (roster, t) => (t.bond ? roster.find((q) => q.id === t.bond)?.name ?? null : null);
