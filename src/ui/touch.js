// The touchscreen's overlay (core/touch.js drives it): in lead mode the two sticks, drawn
// where the thumbs land, the aim stick with its fire ring, and USE, RELOAD and the player's
// ABILITY (sim/abilities.js) by the right thumb (the rest of lead mode's buttons are the HUD's own bar, grown for fingers - hud.css
// #hud.touch); in either mode pause and full screen under the tracker; and on a phone held
// upright the card asking for it sideways. Shown only with #hud.touch (ui/hud.js setTouch).
import { TOUCH, wantsRotate } from '../core/touch.js';

const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

export class TouchHud {
  constructor(root, game) {
    this.game = game;
    this.el = root.appendChild(h(`<div id="touchpad">
      <div class="stick move"><div class="base"></div><div class="knob"></div></div>
      <div class="stick aim"><div class="base"></div><div class="ring"></div><div class="knob"></div></div>
      <div class="tbtns"><button class="tbtn use" data-id="use">USE</button><button class="tbtn reload" data-id="reload">RELOAD</button><button class="tbtn abil" data-id="ability">ABILITY</button></div>
      <div class="tbar"><button class="tb pause" data-id="pause" title="Pause">II</button><button class="tb full" title="Full screen">⛶</button></div>
      <div class="rotate"><div><b>TURN IT SIDEWAYS</b><small>the derelict is a long ship</small></div></div>
    </div>`));
    this.sticks = { move: this.el.querySelector('.stick.move'), aim: this.el.querySelector('.stick.aim') };
    this.rotateEl = this.el.querySelector('.rotate');
    for (const b of this.el.querySelectorAll('[data-id]')) b.addEventListener('click', () => game.command(b.dataset.id));
    const full = this.el.querySelector('.full');
    full.hidden = !document.documentElement.requestFullscreen;
    full.addEventListener('click', () => this.fullscreen());
    document.addEventListener('fullscreenchange', () => full.classList.toggle('on', !!document.fullscreenElement));
    window.addEventListener('resize', () => this.fit());
    this.fit();
  }

  /** A phone held upright gets the hint (the side-on ship wants it sideways). */
  fit() {
    this.rotateEl.classList.toggle('show', wantsRotate(window.innerWidth, window.innerHeight, this.game.hud?.touch));
  }

  async fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen();
        await screen.orientation?.lock?.('landscape').catch(() => {});
      }
    } catch { /* not allowed here (iOS Safari has no full screen for a page) */ }
  }

  /** core/touch.js onStick: draw the stick under the thumb, or take it away (null). */
  stick(role, s) {
    const el = this.sticks[role];
    if (!el) return;
    if (!s) { el.classList.remove('show'); return; }
    el.classList.add('show');
    el.style.left = `${s.anchor.x}px`;
    el.style.top = `${s.anchor.y}px`;
    const d = Math.min(TOUCH.STICK_R, Math.hypot(s.point.x - s.anchor.x, s.point.y - s.anchor.y));
    const a = Math.atan2(s.point.y - s.anchor.y, s.point.x - s.anchor.x);
    el.querySelector('.knob').style.transform = `translate(${(Math.cos(a) * d).toFixed(1)}px, ${(Math.sin(a) * d).toFixed(1)}px)`;
    el.classList.toggle('fire', !!s.fire);
  }

  /** Once a frame: lead mode's buttons only in lead mode; the pause button lit while paused. */
  update() {
    const g = this.game;
    this.el.classList.toggle('lead', !!g.world?.lead);
    this.el.querySelector('.pause').classList.toggle('on', !!g.loop?.paused && !g.map?.open);
  }
}
