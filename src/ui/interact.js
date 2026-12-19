// In-world interactions: no buttons for navigation - the player points at things in the scene.
// Hovering near a door, ladder, stairwell, crate, terminal, survivor or fuel barrel the squad
// has seen shows a ring and what the squad would do ("Breach the door"); a click makes it their
// goal (world.nudge -> sim/doctrine.js). A marker stays on the target until they've done it.
// Encounters (sim/encounters.js) put their choices in the scene too: a card over the object,
// each option with who'd do it and the odds, and a clock - when it runs out, the orders decide.
// Lead mode: no pointing - the ring and tag sit on whatever the player's marine could use
// right now (world.useTarget; A or E does it), and the D-pad walks a card's options.
// A touchscreen (core/touch.js): a tap is the hover and the click in one (tap), with a wider
// reach for a finger, and the ring and tag flash where it landed.
import { TOUCH, nearest } from '../core/touch.js';

const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const PICK_PX = 34; // how close (screen px) the cursor must be to an object

export class Interact {
  constructor(stage, hudRoot, game) {
    this.stage = stage;
    this.game = game;
    this.el = hudRoot.appendChild(h('<div id="interact"><div class="ring"></div><div class="tag"></div><div class="order"><i></i><span></span></div></div>'));
    this.ring = this.el.querySelector('.ring');
    this.tag = this.el.querySelector('.tag');
    this.orderEl = this.el.querySelector('.order');
    this.encEl = this.el.appendChild(h('<div class="enc"></div>'));
    this.encId = null;
    this.encIndex = 0;
    this.mouse = null;
    this.hover = null;
    this.flash = null; // a tap's target, shown for a moment: { t, until }
    stage.addEventListener('mousemove', (e) => { this.mouse = { x: e.clientX, y: e.clientY }; });
    stage.addEventListener('mouseleave', () => { this.mouse = null; });
    window.addEventListener('resize', () => { this.stageRect = null; });
    stage.addEventListener('click', () => {
      if (!this.hover || this.world?.status !== 'playing' || this.world.lead) return; // (lead: a click fires)
      if (this.hover.kind === 'move') this.game.command('move', this.hover.move);
      else this.game.command('nudge', this.hover.id);
    });
  }

  /** The encounter card: choices in the scene, with odds and a clock. */
  encounter(w) {
    const sq = w.squad;
    const d = sq.state === 'decision' && sq.decision?.encounter ? sq.decision : null;
    this.encEl.style.display = d ? 'block' : 'none';
    if (!d) { this.encId = null; return; }
    if (d.id !== this.encId) {
      this.encId = d.id;
      this.encSize = null;
      this.encHl = -1;
      this.encIndex = Math.max(0, d.options.findIndex((o) => !o.off));
      const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      this.encEl.innerHTML = `<div class="et">${esc(d.title)}</div><div class="ex">${esc(d.text)}</div>`
        + d.options.map((o, i) => `<button data-i="${i}" ${o.off ? 'disabled' : ''}><kbd>${i + 1}</kbd><b>${esc(o.label)}</b>`
          + `${o.note ? `<small>${esc(o.off ? 'nothing left in the kit for it' : o.note)}</small>` : ''}`
          + `${o.odds !== undefined ? `<span class="odds ${o.odds >= 0.65 ? 'good' : o.odds < 0.4 ? 'bad' : ''}">${esc(o.who)} · ${Math.round(o.odds * 100)}%</span>` : ''}</button>`).join('')
        + `<div class="clock"><i></i></div><div class="auto">${this.game.hud?.touch ? 'tap one - or the squad decides' : w.lead ? 'D-pad ▲▼ then A · or the followers decide' : 'or the squad follows its orders'}</div>`;
      this.encEl.querySelectorAll('button').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.game.command(`option${+b.dataset.i + 1}`);
      }));
    }
    if (w.lead && this.encHl !== this.encIndex) {
      this.encHl = this.encIndex;
      this.encEl.querySelectorAll('button').forEach((b, i) => b.classList.toggle('hl', i === this.encIndex));
    }
    // Over the object, but kept on screen (the card scales with the HUD - ui/hud.js).
    const p = this.view.toScreen(d.x, d.y + 2.6);
    const ui = this.game.hud?.ui ?? 1;
    const size = this.encSize ??= { w: this.encEl.offsetWidth, h: this.encEl.offsetHeight, clock: this.encEl.querySelector('.clock i') }; // (measured once per card)
    const half = (size.w / 2) * ui + 10;
    this.encEl.style.left = `${Math.max(half, Math.min(window.innerWidth - half, p.x))}px`;
    this.encEl.style.top = `${Math.max(size.h * ui + 10, p.y)}px`;
    const left = Math.max(0, (d.deadline - w.time) / (d.deadline - (d.askedAt ?? d.deadline - 8)));
    size.clock.style.width = `${left * 100}%`;
  }

  /** The walkable spot under the cursor, in a room the squad has seen (screen -> world). */
  floorAt(w, mx, my, rect) {
    const b = this.view.camera.bounds();
    const wx = b.x0 + (mx / rect.width) * (b.x1 - b.x0);
    const wy = b.y1 - (my / rect.height) * (b.y1 - b.y0);
    const room = w.level.rooms.find((r) => (r.seen || r.explored) && wx >= r.x0 && wx <= r.x1 && wy >= r.y0 - 0.3 && wy <= r.y1 + 0.2);
    const spot = room && w.floorSpot(room.id, wx);
    if (!spot) return null;
    const p = this.view.toScreen(spot.x, room.y0 + 0.05);
    return { kind: 'move', id: 'move', move: spot, label: 'Move here', sx: p.x, sy: p.y };
  }

  bind(world, view) {
    this.world = world;
    this.view = view;
    this.flash = null;
  }

  /** The interactable nearest a point on the stage, within `radius` px - failing that, with Manual orders, the floor there. */
  pick(w, mx, my, rect, radius = PICK_PX) {
    const ts = [];
    for (const t of w.interactables()) {
      const p = this.view.toScreen(t.x, t.y);
      ts.push({ ...t, sx: p.x, sy: p.y });
    }
    return nearest(ts, mx, my, radius) ?? (w.doctrine?.manual ? this.floorAt(w, mx, my, rect) : null);
  }

  /** A tap on the scene (core/touch.js): the thing under the finger, or a spot on the floor, and the order goes out. */
  tap(x, y) {
    const w = this.world;
    if (!w || !this.view || w.status !== 'playing' || w.lead) return false;
    const rect = this.stage.getBoundingClientRect();
    const t = this.pick(w, x - rect.left, y - rect.top, rect, TOUCH.PICK_PX);
    if (!t) return false;
    this.flash = { t, until: performance.now() + 700 };
    if (t.kind === 'move') this.game.command('move', t.move);
    else this.game.command('nudge', t.id);
    return true;
  }

  // Lead mode: an encounter's card on the controller.
  encounterOpen() { return !!this.encId && this.world?.squad.state === 'decision' && !!this.world.squad.decision?.encounter; }

  moveHighlight(d) {
    const opts = this.world?.squad.decision?.options ?? [];
    if (!opts.length) return;
    let i = this.encIndex;
    for (let k = 0; k < opts.length; k++) {
      i = (i + d + opts.length) % opts.length;
      if (!opts[i].off) break;
    }
    this.encIndex = i;
  }

  pickHighlighted() { if (this.encounterOpen()) this.game.command(`option${this.encIndex + 1}`); }

  /** B: the last option - leaving it be, or turning back. */
  pickLast() {
    const opts = this.world?.squad.decision?.options ?? [];
    if (opts.length) this.game.command(`option${opts.length}`);
  }

  update() {
    const w = this.world;
    if (!w || !this.view) return;
    this.encounter(w);
    // Hover: the nearest interactable to the cursor, on screen. Lead: whatever he could use.
    this.hover = null;
    if (w.lead) {
      const t = w.status === 'playing' ? w.useTarget() : null;
      if (t) { const p = this.view.toScreen(t.x, t.y); this.hover = { ...t, sx: p.x, sy: p.y }; }
    } else if (this.mouse && w.status === 'playing') {
      const rect = this.stageRect ??= this.stage.getBoundingClientRect();
      // (Manual orders: anywhere on the floor of a room the squad knows is somewhere to go.)
      this.hover = this.pick(w, this.mouse.x - rect.left, this.mouse.y - rect.top, rect);
    }
    // A tap's target stays marked for a moment, where the finger found it.
    if (!this.hover && this.flash) {
      if (performance.now() < this.flash.until && w.status === 'playing') this.hover = this.flash.t;
      else this.flash = null;
    }
    const hv = this.hover;
    this.stage.style.cursor = w.lead ? 'crosshair' : hv ? 'pointer' : '';
    this.ring.style.display = this.tag.style.display = hv ? 'block' : 'none';
    if (hv) {
      this.ring.style.left = this.tag.style.left = `${hv.sx}px`;
      this.ring.style.top = this.tag.style.top = `${hv.sy}px`;
      this.ring.dataset.kind = hv.kind;
      if (this.tag.textContent !== hv.label) this.tag.textContent = hv.label;
    }
    // The standing nudge: where the squad is heading on the player's word.
    const d = w.doctrine;
    const o = d?.override && d.override.verb !== 'turn' && d.override.target?.label ? d.override.target : null;
    const target = d?.forced?.alive ? { x: d.forced.x, y: d.forced.y + 0.7, label: 'Shoot the barrel' } : o;
    this.orderEl.style.display = target ? 'block' : 'none';
    if (target) {
      const p = this.view.toScreen(target.x, target.y);
      this.orderEl.style.left = `${p.x}px`;
      this.orderEl.style.top = `${p.y}px`;
      const text = `ORDER: ${target.label}`;
      const span = this.orderEl.querySelector('span');
      if (span.textContent !== text) span.textContent = text;
    }
  }
}
