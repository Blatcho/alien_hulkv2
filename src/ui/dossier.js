// A trooper's dossier (the Kestrel tab, ui/kestrel.js: click a card): his rank and level, his
// record, the specialities his promotions taught him (meta/specialities.js), his quirks, his
// bond-mate, and the lines of his history (meta/bonds.js note) - newest first.
import { ARCHETYPES } from '../meta/candidates.js';
import { bondName } from '../meta/bonds.js';
import { LEVELS, levelFor } from '../meta/profile.js';
import { QUIRKS } from '../meta/quirks.js';
import { tierForLevel } from '../meta/ranks.js';
import { SPECS, SPEC_MAX } from '../meta/specialities.js';
import { esc } from './cards.js';

export function dossierHtml(p, t) {
  const lvl = levelFor(t.xp);
  const tier = tierForLevel(lvl);
  const next = LEVELS[lvl] ?? null;
  const specs = (t.specs ?? []).filter((k) => SPECS[k]).map((k) => `<li><b>${esc(SPECS[k].label)}</b><small>${esc(SPECS[k].text)}</small></li>`).join('')
    || '<li class="empty">None yet: every promotion teaches one, Corporal to Captain.</li>';
  const quirks = (t.quirks ?? []).filter((k) => QUIRKS[k]).map((k) => `<li class="${QUIRKS[k].good ? 'good' : 'bad'}"><b>${esc(QUIRKS[k].label)}</b><small>${esc(QUIRKS[k].text)}</small></li>`).join('');
  const mate = bondName(p.roster, t);
  const history = [...(t.history ?? [])].reverse().map((h) => `<li><span>${h.run ? `op ${h.run}` : 'start'}</span>${esc(h.text)}</li>`).join('')
    || '<li class="empty">Nothing on file yet.</li>';
  const down = t.downsEver ?? 0;
  return `<div class="dossier" style="--rank:${tier.color}">
    <h2>DOSSIER <small>${esc(tier.abbr)} ${esc(t.name)} · ${esc(ARCHETYPES[t.archetype]?.label ?? '')} · level ${lvl}${next ? ` · ${t.xp}/${next} XP` : ' · top of the ladder'}</small></h2>
    <div class="drow"><span>${t.kills} kills</span><span>${t.runs} ops</span><span>${down ? `down ${down} time${down === 1 ? '' : 's'}` : 'never down'}</span>${mate ? `<span class="bond">◆ bonded with ${esc(mate)}</span>` : '<span>no bond yet</span>'}${t.rest > 0 && t.wound ? `<span class="wound">resting a bad ${esc(t.wound)}</span>` : ''}</div>
    <div class="dcols">
      <div><h3>SPECIALITIES <small>${(t.specs ?? []).length}/${SPEC_MAX}</small></h3><ul>${specs}</ul>${quirks ? `<h3>QUIRKS</h3><ul>${quirks}</ul>` : ''}</div>
      <div><h3>HISTORY</h3><ul class="hist">${history}</ul></div>
    </div>
  </div>`;
}
